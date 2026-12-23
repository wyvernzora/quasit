import type { Context, Input, Output } from "./types.js";

type Category = Awaited<ReturnType<Context["tools"]["classify"]>>["category"];
type Queue = NonNullable<Output["queue"]>;

function chooseQueue(category: Category, orderRef: string): Queue {
  if (category === "general") return "general";
  if (category === "order" && /^ORD-[0-9]+$/.test(orderRef)) return "orders";
  return "review";
}

export default async function routeTicket({ id }: Input, { tools }: Context): Promise<Output> {
  const ticket = await tools.get({ id });
  if (!ticket.open) return { status: "closed" };

  const { category } = await tools.classify({ message: ticket.message });
  const queue = chooseQueue(category, ticket.orderRef);
  const { applied } = await tools.route({ id, version: ticket.version, queue });
  return applied ? { status: "routed", queue } : { status: "stale" };
}
