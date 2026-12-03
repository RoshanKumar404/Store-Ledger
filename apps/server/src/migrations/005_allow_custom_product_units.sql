-- Migration 005: Drop legacy unit IN ('pc', 'kg', 'l') constraint to support user-defined custom product units (§BE-02)
ALTER TABLE product DROP CONSTRAINT IF EXISTS product_unit_check;
ALTER TABLE product ADD CONSTRAINT product_unit_length_check CHECK (char_length(unit) BETWEEN 1 AND 20);
