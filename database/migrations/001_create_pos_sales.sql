CREATE TABLE IF NOT EXISTS sales (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    idempotency_key UUID NOT NULL UNIQUE,
    customer_name VARCHAR(200) NOT NULL,
    phone VARCHAR(30) NOT NULL DEFAULT '',
    items JSONB NOT NULL,
    total_ugx BIGINT NOT NULL CHECK (total_ugx >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sales_created_at_idx
ON sales(created_at DESC);

CREATE OR REPLACE FUNCTION complete_pos_sale(
    p_idempotency_key UUID,
    p_customer_name TEXT,
    p_phone TEXT,
    p_items JSONB
)
RETURNS TABLE (
    sale_id BIGINT,
    customer_name VARCHAR(200),
    phone VARCHAR(30),
    items JSONB,
    total_ugx BIGINT,
    created_at TIMESTAMPTZ,
    duplicate BOOLEAN
)
LANGUAGE plpgsql
AS $function$
DECLARE
    v_raw JSONB;
    v_item RECORD;
    v_existing sales%ROWTYPE;
    v_name VARCHAR(200);
    v_product_name VARCHAR(200);
    v_phone VARCHAR(30);
    v_price BIGINT;
    v_stock INTEGER;
    v_active BOOLEAN;
    v_subtotal NUMERIC;
    v_total NUMERIC := 0;
    v_snapshot JSONB := '[]'::JSONB;
BEGIN
    IF p_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'Invalid sale key';
    END IF;

    IF p_customer_name IS NULL
       OR LENGTH(BTRIM(p_customer_name)) < 2
       OR LENGTH(BTRIM(p_customer_name)) > 200 THEN
        RAISE EXCEPTION 'Invalid customer name';
    END IF;

    IF p_phone IS NOT NULL AND LENGTH(BTRIM(p_phone)) > 30 THEN
        RAISE EXCEPTION 'Invalid phone number';
    END IF;

    IF p_items IS NULL
       OR JSONB_TYPEOF(p_items) <> 'array'
       OR JSONB_ARRAY_LENGTH(p_items) < 1
       OR JSONB_ARRAY_LENGTH(p_items) > 20 THEN
        RAISE EXCEPTION 'Invalid sale items';
    END IF;

    FOR v_raw IN SELECT value FROM JSONB_ARRAY_ELEMENTS(p_items)
    LOOP
        IF JSONB_TYPEOF(v_raw) <> 'object'
           OR COALESCE(v_raw->>'product_id', '') !~ '^[1-9][0-9]{0,18}$'
           OR COALESCE(v_raw->>'quantity', '') !~ '^[1-9][0-9]{0,3}$'
           OR (v_raw->>'product_id')::NUMERIC > 9223372036854775807
           OR (v_raw->>'quantity')::INTEGER > 1000 THEN
            RAISE EXCEPTION 'Invalid sale item';
        END IF;
    END LOOP;

    PERFORM PG_ADVISORY_XACT_LOCK(
        HASHtextextended(p_idempotency_key::TEXT, 0)
    );

    SELECT * INTO v_existing
    FROM sales
    WHERE idempotency_key = p_idempotency_key;

    IF FOUND THEN
        RETURN QUERY
        SELECT v_existing.id, v_existing.customer_name,
               v_existing.phone, v_existing.items,
               v_existing.total_ugx, v_existing.created_at, TRUE;
        RETURN;
    END IF;

    v_name := BTRIM(p_customer_name);
    v_phone := COALESCE(BTRIM(p_phone), '');

    FOR v_item IN
        SELECT
            (value->>'product_id')::BIGINT AS product_id,
            SUM((value->>'quantity')::INTEGER)::BIGINT AS quantity
        FROM JSONB_ARRAY_ELEMENTS(p_items)
        GROUP BY (value->>'product_id')::BIGINT
        ORDER BY (value->>'product_id')::BIGINT
    LOOP
        IF v_item.quantity > 1000 THEN
            RAISE EXCEPTION 'Quantity exceeds allowed limit';
        END IF;

        SELECT p.name, p.price_ugx, p.stock_quantity, p.active
        INTO v_product_name, v_price, v_stock, v_active
        FROM products p
        WHERE p.id = v_item.product_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Product unavailable';
        END IF;

        IF NOT v_active THEN
            RAISE EXCEPTION 'Product unavailable';
        END IF;

        IF v_stock < v_item.quantity THEN
            RAISE EXCEPTION 'Insufficient stock for product %', v_item.product_id;
        END IF;

        v_subtotal := v_price::NUMERIC * v_item.quantity;

        IF v_subtotal > 9223372036854775807
           OR v_total + v_subtotal > 9223372036854775807 THEN
            RAISE EXCEPTION 'Sale total exceeds allowed limit';
        END IF;

        UPDATE products
        SET stock_quantity = stock_quantity - v_item.quantity,
            updated_at = NOW()
        WHERE id = v_item.product_id;

        v_total := v_total + v_subtotal;

        v_snapshot := v_snapshot || JSONB_BUILD_ARRAY(
            JSONB_BUILD_OBJECT(
                'product_id', v_item.product_id,
                'name', v_product_name,
                'quantity', v_item.quantity,
                'unit_price_ugx', v_price,
                'subtotal_ugx', v_subtotal
            )
        );
    END LOOP;

    RETURN QUERY
    INSERT INTO sales (
        idempotency_key, customer_name, phone, items, total_ugx
    )
    VALUES (
        p_idempotency_key, v_name, v_phone,
        v_snapshot, v_total::BIGINT
    )
    RETURNING sales.id, sales.customer_name, sales.phone,
              sales.items, sales.total_ugx, sales.created_at, FALSE;
END;
$function$;

-- Restrict POS sale execution to explicitly authorized database roles.
REVOKE EXECUTE ON FUNCTION
    public.complete_pos_sale(UUID, TEXT, TEXT, JSONB)
FROM PUBLIC;
