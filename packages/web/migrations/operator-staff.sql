-- Executar uma única vez. Todas as fichas existentes ficam na IBERDROLA.
BEGIN IMMEDIATE;

ALTER TABLE employees ADD COLUMN operator TEXT NOT NULL DEFAULT 'iberdrola'
  CHECK (operator IN ('iberdrola', 'goldenergy', 'nos', 'meo', 'vodafone', 'prosegur'));
CREATE INDEX idx_employees_operator_name ON employees (operator, name);

CREATE TABLE operator_user_employees (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  operator TEXT NOT NULL CHECK (operator IN ('goldenergy', 'nos', 'meo', 'vodafone', 'prosegur')),
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX idx_operator_user_employee ON operator_user_employees (user_id, operator);
CREATE UNIQUE INDEX idx_operator_employee_account ON operator_user_employees (employee_id);

CREATE TRIGGER operator_staff_immutable BEFORE UPDATE OF operator ON employees
WHEN NEW.operator IS NOT OLD.operator
BEGIN SELECT RAISE(ABORT, 'O operador da ficha não pode ser alterado'); END;

CREATE TRIGGER operator_staff_link_insert BEFORE INSERT ON operator_user_employees
WHEN NOT EXISTS (SELECT 1 FROM employees WHERE id = NEW.employee_id AND operator = NEW.operator)
BEGIN SELECT RAISE(ABORT, 'A ficha não pertence ao operador da associação'); END;

CREATE TRIGGER operator_staff_link_update BEFORE UPDATE OF employee_id, operator ON operator_user_employees
WHEN NOT EXISTS (SELECT 1 FROM employees WHERE id = NEW.employee_id AND operator = NEW.operator)
BEGIN SELECT RAISE(ABORT, 'A ficha não pertence ao operador da associação'); END;

COMMIT;
