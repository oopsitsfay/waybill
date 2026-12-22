export type Status = "unpaid" | "part-paid" | "paid" | "overpaid";

export const statusOf = (amount: bigint, received: bigint): Status =>
  received === 0n ? "unpaid" : received < amount ? "part-paid" : received === amount ? "paid" : "overpaid";

export const STATUS_TEXT: Record<Status, string> = {
  unpaid: "Not paid", "part-paid": "Part paid", paid: "Paid", overpaid: "Overpaid",
};
