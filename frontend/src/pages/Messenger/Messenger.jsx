import { useCallback, useState } from "react";
import { api, can } from "../../api/client";
import { EmployeeLink } from "../Profile/EmployeeCard";
import EntityChat from "../../components/EntityChat/EntityChat";
import Icon from "../../components/Icon/Icon";
import Modal from "../../components/Modal/Modal";
import Pagination from "../../components/Pagination/Pagination";
import RequestState from "../../components/RequestState/RequestState";
import SearchInput from "../../components/SearchInput/SearchInput";
import { useApiResource } from "../../hooks/useApiResource";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { useWebSocket } from "../../hooks/useWebSocket";
import { TASK_STATUS_LABELS } from "../Tasks/taskStatus";
import { formatDateTime } from "../../utils/format";
import NewRoom from "./NewRoom";
import "./Messenger.css";

function ChatIcon({ icon, person }) {
  return person
    ? <EmployeeLink user={person} variant="avatar" size={36} />
    : <span className="messenger-chat-icon"><Icon name={icon} size={19} /></span>;
}

function DialogList({ dialogs, activeId, onSelect, request, empty }) {
  return (
    <div className="messenger-list-scroll">
      {(request.error || !dialogs.length) && <RequestState request={request} empty={empty} />}
      <ul aria-label="Диалоги">
        {dialogs.map(({ id, title, detail, timestamp, unread, person, icon }) => (
          <li key={id} className={`messenger-dialog ${id === activeId ? "active" : ""}`}>
            <ChatIcon icon={icon} person={person} />
            <span className="messenger-dialog-text">
              {person && <strong><EmployeeLink user={person} variant="name" /></strong>}
              <button type="button" className="messenger-dialog-open" aria-current={id === activeId ? "page" : undefined}
                aria-label={person ? `Открыть диалог · ${title}` : undefined} onClick={() => onSelect(id)}>
                {!person && <strong>{title}</strong>}
                <span className="muted">{detail}</span>
              </button>
            </span>
            {(timestamp || unread > 0) && <span className="messenger-dialog-meta">
              {timestamp && <time dateTime={timestamp}>{formatDateTime(timestamp)}</time>}
              {unread > 0 && <span className="badge badge-accent" title="Непрочитанные сообщения">{unread}</span>}
            </span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ThreadHeader({ title, icon, person, onBack, children }) {
  return (
    <header className="messenger-thread-head">
      <button type="button" className="btn btn-ghost btn-icon messenger-back" aria-label="К списку чатов" onClick={onBack}>
        <Icon name="chevronLeft" />
      </button>
      <ChatIcon icon={icon} person={person} />
      <h2>{person ? <EmployeeLink user={person} variant="name" /> : title}</h2>
      {children}
    </header>
  );
}

function ThreadState({ request, empty, onBack }) {
  return (
    <section className="messenger-thread">
      {onBack && <ThreadHeader title="Диалог" icon="chat" onBack={onBack} />}
      <div className="messenger-empty">
        <Icon name="chat" size={32} />
        <RequestState request={request} empty={empty} />
      </div>
    </section>
  );
}

function RoomThread({ room, usersById, currentUserId, onBack, icon }) {
  const [showPeople, setShowPeople] = useState(false);
  const [readFailure, setReadFailure] = useState(null);
  const readRoom = useCallback((messageId) => {
    api(`/api/chats/messenger/${encodeURIComponent(room.id)}/read`, { method: "POST", body: { message_id: messageId } })
      .then(() => setReadFailure(null))
      .catch((error) => setReadFailure({ messageId, message: error.message }));
  }, [room.id]);

  return (
    <section className="messenger-thread" aria-label="Переписка">
      <ThreadHeader title={room.title} icon={icon} person={room.person} onBack={onBack}>
        {room.kind === "group" && (
          <button type="button" className="btn btn-sm" onClick={() => setShowPeople(true)}>Участники · {room.member_ids.length}</button>
        )}
      </ThreadHeader>
      {readFailure && <div className="notice notice-error request-state" role="alert">
        <span>{readFailure.message}</span>
        <button className="btn btn-sm" onClick={() => readRoom(readFailure.messageId)}>Повторить отметку</button>
      </div>}
      <EntityChat entityType="room" entityId={room.id} currentUserId={currentUserId} memberIds={room.member_ids} onSeen={readRoom} />
      {showPeople && <Modal title={`Участники · ${room.title}`} compact onClose={() => setShowPeople(false)}>
        <ul className="form-stack">
          {room.member_ids.map((id) => {
            const user = usersById.get(id);
            return <li key={id} className="messenger-person"><EmployeeLink user={user} /></li>;
          })}
        </ul>
      </Modal>}
    </section>
  );
}

function PersonalRooms({ section, currentUser, activeId, person, onSelect }) {
  const [search, setSearch] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [newRoom, setNewRoom] = useState(false);
  const request = useApiResource(`/api/chats/messenger?kind=${section.id}`);
  const users = useApiResource("/api/users");
  const byId = new Map((users.data?.items || []).map((user) => [user.user_id, user]));

  useWebSocket(true, [], (event) => {
    if (event.type === "notification" || event.type === "messenger_updated") request.reload();
  }, request.reload, { syncOnOpen: true });

  const rooms = (request.data?.items || []).map((room) => {
    const peer = room.kind === "direct" ? byId.get(room.member_ids.find((id) => id !== currentUser.user_id)) : null;
    return {
      ...room, id: room.chat_id, title: room.name || peer?.full_name || "Диалог",
      detail: room.last_message || "Сообщений пока нет", person: peer, icon: section.icon,
      timestamp: room.last_message_at, unread: room.unread_count,
    };
  });
  const selected = rooms.find((room) => room.id === activeId);
  const term = search.trim().toLocaleLowerCase("ru");
  const dialogs = rooms.filter((room) => (!unreadOnly || room.unread > 0) && room.title.toLocaleLowerCase("ru").includes(term));
  const back = () => onSelect("");
  const closeNew = () => {
    setNewRoom(false);
    if (person) onSelect(activeId);
  };
  return (
    <>
      <section className="messenger-list" aria-label={section.title}>
        <div className="messenger-list-head">
          <h2>{section.title}</h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm messenger-add"
            aria-label={section.id === "direct" ? "Новый диалог" : "Новая группа"}
            title={section.id === "direct" ? "Новый диалог" : "Новая группа"}
            onClick={() => setNewRoom(true)}><Icon name="plus" /></button>
          <div className="messenger-search">
            <SearchInput aria-label="Поиск диалогов" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className="tabs-row">
            <button className={`tab-pill ${!unreadOnly ? "active" : ""}`} aria-pressed={!unreadOnly}
              onClick={() => setUnreadOnly(false)}>Все</button>
            <button className={`tab-pill ${unreadOnly ? "active" : ""}`} aria-pressed={unreadOnly}
              onClick={() => setUnreadOnly(true)}>Непрочитанные</button>
          </div>
        </div>
        {users.error && <RequestState request={users} />}
        <DialogList dialogs={dialogs} request={request} activeId={activeId} onSelect={onSelect}
          empty={term ? "Диалоги не найдены" : unreadOnly ? "Непрочитанных диалогов нет" : "Диалогов пока нет"} />
      </section>
      {selected
        ? <RoomThread key={selected.id} room={selected} usersById={byId} icon={section.icon}
          currentUserId={currentUser.user_id} onBack={back} />
        : <ThreadState request={activeId ? request : {}} onBack={activeId ? back : null}
          empty={activeId ? "Диалог недоступен" : "Выберите диалог"} />}
      {(newRoom || person) && <NewRoom key={person || section.id} kind={section.id} person={person} usersRequest={users}
        currentUserId={currentUser.user_id} onClose={closeNew}
        onCreated={(id) => { setNewRoom(false); setUnreadOnly(false); setSearch(""); request.reload(); onSelect(id); }} />}
    </>
  );
}

function ContextRooms({ section, currentUser, activeId, onSelect, onOpenRecord }) {
  const isTask = section.id === "tasks";
  const entityType = isTask ? "task" : "deal";
  const canSeeAll = can(currentUser, "tasks.boards.manage");
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState(canSeeAll ? "scope=all" : "scope=my");
  const boards = useApiResource(isTask ? "/api/boards" : null);
  const params = new URLSearchParams(isTask ? scope : "");
  if (search.trim()) params.set("q", search.trim());
  const request = usePagedCollection(`/api/${section.id}?${params}`, 0, 24);
  const recordRequest = useApiResource(activeId ? `/api/${section.id}/${encodeURIComponent(activeId)}` : null);
  const record = recordRequest.data;
  const dialogs = request.items.map((item) => ({
    id: isTask ? item.task_id : item.deal_id,
    title: item.title,
    detail: isTask ? TASK_STATUS_LABELS[item.status] : item.stage_name,
    icon: section.icon,
  }));
  const back = () => onSelect("");
  return (
    <>
      <section className="messenger-list" aria-label={section.title}>
        <div className="messenger-list-head">
          <h2>{section.title}</h2>
          <div className="messenger-search">
            <SearchInput aria-label={isTask ? "Поиск задач для чата" : "Поиск сделок для чата"} maxLength={150}
              value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          {isTask && <select className="select" aria-label="Где искать задачи"
            value={scope} onChange={(event) => setScope(event.target.value)}>
            {canSeeAll && <option value="scope=all">Все задачи</option>}
            <option value="scope=my">Мои задачи</option>
            <option value="scope=created">Порученные</option>
            <option value="scope=role">Задачи роли</option>
            {boards.data?.items?.map((board) => (
              <option key={board.board_id} value={`board_id=${encodeURIComponent(board.board_id)}`}>{board.name}</option>
            ))}
          </select>}
        </div>
        {boards.error && <RequestState request={boards} />}
        <DialogList dialogs={dialogs} request={request} activeId={activeId} onSelect={onSelect}
          empty={isTask ? "Задач не найдено" : "Сделок не найдено"} />
        <Pagination collection={request} />
      </section>
      {record
        ? <section className="messenger-thread" aria-label="Переписка">
          <ThreadHeader title={record.title} icon={section.icon} onBack={back}>
            <button type="button" className="btn btn-sm" onClick={() => onOpenRecord(entityType, activeId)}>
              {isTask ? "Открыть задачу" : "Открыть сделку"}
            </button>
          </ThreadHeader>
          <EntityChat key={activeId} entityType={entityType} entityId={activeId} currentUserId={currentUser.user_id} />
        </section>
        : <ThreadState request={recordRequest} onBack={activeId ? back : null}
          empty={activeId ? "Чат недоступен" : isTask ? "Выберите задачу" : "Выберите сделку"} />}
    </>
  );
}

export default function Messenger({ section, sections, activeId, person, currentUser, onSection, onChat, onOpenRecord }) {
  const personal = section.id === "direct" || section.id === "group";
  return (
    <div className="page messenger-page">
      <div className="page-head"><h1 className="page-title">Мессенджер</h1></div>
      <div className={`panel messenger-layout ${activeId ? "messenger-has-thread" : ""}`}>
        <nav className="messenger-rail" aria-label="Разделы мессенджера">
          {sections.map(({ id, title, label, icon }) => (
            <button key={id} type="button" title={title} aria-label={title}
              className={`messenger-category ${section.id === id ? "active" : ""}`}
              aria-current={section.id === id ? "page" : undefined} onClick={() => onSection(id)}>
              <Icon name={icon} size={20} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        {personal
          ? <PersonalRooms key={section.id} section={section} currentUser={currentUser}
            activeId={activeId} person={person} onSelect={onChat} />
          : <ContextRooms key={section.id} section={section} currentUser={currentUser}
            activeId={activeId} onSelect={onChat} onOpenRecord={onOpenRecord} />}
      </div>
    </div>
  );
}
