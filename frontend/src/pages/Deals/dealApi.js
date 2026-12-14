import { api } from "../../api/client";

export async function moveDeal(deal, stageId) {
  if (stageId === deal.stage_id) return deal;
  let offset = 0;
  let lastOrder = null;
  const pageSize = 100;
  while (true) {
    const params = new URLSearchParams({ stage_id: stageId, limit: pageSize, offset });
    const { items } = await api(`/api/deals?${params}`);
    if (items.length) lastOrder = items.at(-1).sort_order;
    if (items.length < pageSize) break;
    offset += pageSize;
  }
  return api(`/api/deals/${deal.deal_id}/move`, {
    method: "PATCH",
    body: { stage_id: stageId, prev_sort_order: lastOrder, next_sort_order: null },
  });
}
