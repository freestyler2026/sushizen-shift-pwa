/**
 * A Store → CK row is the CK's own price list: the store buys from the Central
 * Kitchen, which is not a vendor and so is not in the supplier list (Yusuke
 * Uejima, 2026-12-12: adding Salmon Main Portion, he could not find "Central
 * Kitchen" to pick). The supplier is set for him. "CK" is kept on rows that
 * already carry it: an edit that renamed it would merge the row into a
 * "Central Kitchen" twin of the same name, which the save does by key.
 */
export const CK_SUPPLIERS = ["Central Kitchen", "CK"];
export const CK_SUPPLIER = "Central Kitchen";
export const isCkType = (t?: string | null) => (t ?? "").trim().toUpperCase() === "CK";

export function supplierForOrderType(prevSupplier: string | undefined, orderType: string): string {
  const prev = (prevSupplier ?? "").trim();
  const wasCk = CK_SUPPLIERS.includes(prev);
  if (isCkType(orderType)) return wasCk ? prev : CK_SUPPLIER;
  return wasCk ? "" : prev;
}
