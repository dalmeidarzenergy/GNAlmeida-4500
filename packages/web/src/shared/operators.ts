export const EXTERNAL_OPERATORS = ["goldenergy", "nos", "meo", "vodafone", "prosegur"] as const;
export const OPERATORS = ["iberdrola", ...EXTERNAL_OPERATORS] as const;
export type ExternalOperator = (typeof EXTERNAL_OPERATORS)[number];
export type Operator = (typeof OPERATORS)[number];
export const OPERATOR_LABELS: Record<Operator, string> = {
  iberdrola: "IBERDROLA", goldenergy: "GOLDENERGY", nos: "NOS", meo: "MEO", vodafone: "VODAFONE", prosegur: "PROSEGUR",
};
export const employeePath = (operator: Operator) => operator === "iberdrola" ? "/funcionarios" : `/funcionarios/${operator}` as const;
export const employeeModule = (operator: Operator) => operator === "iberdrola" ? "funcionarios" as const : `page:/funcionarios/${operator}` as const;
