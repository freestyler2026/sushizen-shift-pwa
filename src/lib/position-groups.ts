// The roles an applicant picks on /apply, by key (db_public_apply.POSITION_GROUPS).
// For screens that only need to show the name; the form and Add Applicant keep
// their own ordered lists.
export const POSITION_GROUP_LABEL: Record<string, string> = {
  pic: "Store Manager / Person in Charge",
  head_chef: "Head Chef / Chef de Partie",
  kitchen: "Cook / Assistant Cook",
  kitchen_helper: "Kitchen Helper",
  cashier: "Cashier",
  driver: "Driver",
  admin_leasing: "Admin and Leasing Assistant",
  accounting_ap_ar: "Accounting Officer – AP and AR",
  finance_accounting: "Finance and Accounting Officer",
  inventory_procurement: "Inventory and Procurement Officer",
  hr_assistant: "HR Assistant",
  recruitment_assistant: "Recruitment Assistant",
  back_office: "Office staff",
};

export function positionGroupLabel(key: string | null | undefined): string {
  const k = String(key || "").trim();
  return POSITION_GROUP_LABEL[k] || k;
}
