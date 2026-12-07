-- Adds the Admin's own login branding (logo, colours, name, tagline).
-- Run it ONCE on a database created before this update: phpMyAdmin →
-- select the database → Import. A fresh install doesn't need it:
-- schema.sql already includes these columns.
--
-- brand_customized = 0 keeps the original JT Digital Marketing Services look.

ALTER TABLE agency_settings
    ADD COLUMN brand_customized TINYINT(1) NOT NULL DEFAULT 0 AFTER office_image_file,
    ADD COLUMN brand_primary    CHAR(7) NULL AFTER brand_customized,
    ADD COLUMN brand_accent     CHAR(7) NULL AFTER brand_primary,
    ADD COLUMN brand_name       VARCHAR(80) NULL AFTER brand_accent,
    ADD COLUMN brand_tagline    VARCHAR(200) NULL AFTER brand_name,
    ADD COLUMN brand_logo_file  VARCHAR(80) NULL AFTER brand_tagline;
