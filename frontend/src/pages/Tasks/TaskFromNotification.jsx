import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import TaskDetails from "./TaskDetails";

export default function TaskFromNotification({ taskId, currentUser, initialTab = "chat", onClose, onChanged }) {
  const request = useApiResource(`/api/tasks/${encodeURIComponent(taskId)}`);
  const users = useApiResource("/api/users").data?.items;

  if (request.data) {
    return <TaskDetails task={request.data} currentUser={currentUser} users={users} initialTab={initialTab}
      onClose={onClose} onChanged={onChanged} />;
  }
  return (
    <Modal title="Карточка задачи" onClose={onClose}>
      <RequestState request={request} empty="Задача не найдена." />
    </Modal>
  );
}
