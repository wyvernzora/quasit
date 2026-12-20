type Category = "order" | "general" | "uncertain";
type Queue = "orders" | "general" | "review";

interface Input {
  id: string;
}

interface Ticket extends Input {
  version: number;
  open: boolean;
  message: string;
  orderRef: string;
}

interface Output {
  status: "closed" | "stale" | "routed";
  queue?: Queue;
}

interface Context {
  tools: {
    get(input: Input): Promise<Ticket>;
    classify(input: { message: string }): Promise<{ category: Category }>;
    route(input: { id: string; version: number; queue: Queue }): Promise<{ applied: boolean }>;
  };
}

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
