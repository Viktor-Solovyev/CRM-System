import { useEffect, useState } from "react";
import { api } from "../../api/client";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import TaskDetails from "./TaskDetails";

async function findInList(taskId, scope, signal) {
  const limit = 100;
  let offset = 0;
  for (;;) {
    const { items } = await api(`/api/tasks?scope=${scope}&limit=${limit}&offset=${offset}`, { signal });
    const item = items.find((candidate) => candidate.task_id === taskId);
    if (item || items.length < limit) return item;
    offset += limit;
  }
}

export default function TaskFromNotification({ taskId, currentUser, onClose, onChanged }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const users = useApiResource("/api/users").data?.items;
  useEffect(() => {
    const controller = new AbortController();
    async function find() {
      const searches = await Promise.allSettled(
        ["my", "created"].map((scope) => findInList(taskId, scope, controller.signal)),
      );
      const directMatch = searches.find((item) => item.status === "fulfilled" && item.value)?.value;
      if (directMatch) return directMatch;
      return findInList(taskId, "role", controller.signal);
    }
    find().then((task) => {
      if (!controller.signal.aborted) setResult({ task, attempt });
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ error, attempt });
    });
    return () => controller.abort();
  }, [taskId, attempt]);

  if (result?.task) {
    return <TaskDetails task={result.task} currentUser={currentUser} users={users} initialTab="chat"
      onClose={onClose} onChanged={onChanged} />;
  }
  const loading = result?.attempt !== attempt;
  return (
    <Modal title="Задача из уведомления" onClose={onClose}>
      <RequestState request={{
        loading, error: !loading ? result?.error : null, reload: () => setAttempt((value) => value + 1),
      }} empty="Задача не найдена в ваших личных, порученных и ролевых задачах." />
    </Modal>
  );
}
