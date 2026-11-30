-- Run once by the PostgreSQL image on a new volume, after the three schemas.
\getenv customers_password CUSTOMERS_PASSWORD
\getenv visits_password VISITS_PASSWORD
\getenv vets_password VETS_PASSWORD
CREATE ROLE customers LOGIN PASSWORD :'customers_password';
CREATE ROLE visits LOGIN PASSWORD :'visits_password';
CREATE ROLE vets LOGIN PASSWORD :'vets_password';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA customers TO customers;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA customers TO customers;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA customers TO customers;
GRANT USAGE ON SCHEMA visits TO visits;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA visits TO visits;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA visits TO visits;
GRANT USAGE ON SCHEMA vets TO vets;
GRANT SELECT ON ALL TABLES IN SCHEMA vets TO vets;
INSERT INTO customers.types (id, name) VALUES
  (1,'cat'), (2,'dog'), (3,'lizard'), (4,'snake'), (5,'bird'), (6,'hamster');
SELECT setval(pg_get_serial_sequence('customers.types','id'),6);
