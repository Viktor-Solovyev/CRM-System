import { api, can } from "../../api/client";

export function canCreateDeal(user) {
  return can(user, "deals.work_own");
}

export function canEditDeal(user, deal, scope = null) {
  if (!deal) return false;
  if (can(user, "deals.work_all")) return true;
  if (can(user, "deals.work_own") && user.user_id === deal.owner_id) return true;
  if (can(user, "deals.work_department") && scope?.own_department_user_ids?.includes(deal.owner_id)) return true;
  if (can(user, "deals.work_subdepartments") && scope?.subdepartment_user_ids?.includes(deal.owner_id)) return true;
  return false;
}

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
