import { createOrder, createStore, newOrderId, type Order } from "../lib/store";
import { allocateDeposit } from "../lib/deposit";

export async function makeOrder(overrides: Partial<Order> = {}) {
  const { store } = await createStore({
    name: `Shop ${Math.random().toString(36).slice(2, 7)}`,
    ownerName: "Ada",
    payoutAddress: "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4",
  });
  const id = newOrderId();
  const deposit = await allocateDeposit(id);
  return createOrder(
    {
      storeSlug: store.slug,
      productId: "prd_x",
      productName: "Ankara Tote",
      quantity: 1,
      totalNgn: 3000,
      usdtAmount: "2100000",
      channel: "web",
      buyer: { name: "Tunde", contact: "t@example.com" },
      deposit,
      ...overrides,
    },
    id,
  );
}
