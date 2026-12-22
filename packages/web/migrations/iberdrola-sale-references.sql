-- Só altera a coluna number de sales; preserva os IDs e relações.
-- Se duas vendas passarem a ter a mesma referência, reverte a transação inteira.
BEGIN IMMEDIATE;
CREATE TEMP TABLE ib_reference_collision_guard (conflicts INTEGER);
CREATE TEMP TRIGGER ib_reference_collision BEFORE INSERT ON ib_reference_collision_guard
WHEN NEW.conflicts > 0
BEGIN SELECT RAISE(ROLLBACK, 'Referências IBERDROLA em conflito: reveja os duplicados VD-/IB-'); END;

INSERT INTO ib_reference_collision_guard (conflicts)
SELECT COUNT(*) FROM (
  SELECT substr(number, 4) AS suffix
  FROM sales
  WHERE (number GLOB 'VD-[0-9][0-9][0-9][0-9]-[0-9]*' OR number GLOB 'IB-[0-9][0-9][0-9][0-9]-[0-9]*')
    AND substr(number, 9) NOT GLOB '*[^0-9]*'
  GROUP BY suffix
  HAVING COUNT(*) > 1 AND SUM(substr(number, 1, 3) = 'VD-') > 0
);

UPDATE sales
SET number = 'IB-' || substr(number, 4)
WHERE number GLOB 'VD-[0-9][0-9][0-9][0-9]-[0-9]*'
  AND substr(number, 9) NOT GLOB '*[^0-9]*';

DROP TABLE ib_reference_collision_guard;
COMMIT;
