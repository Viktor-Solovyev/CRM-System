import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { useWebSocket } from "../../hooks/useWebSocket";
import { formatDateTime, httpLink } from "../../utils/format";
import RequestState from "../RequestState/RequestState";

function ChatBody({ body }) {
  return body.split(/(https?:\/\/[^\s<>"']+)/gi).map((part, index) => {
    const url = httpLink(part);
    return url ? <a key={index} className="link-btn" href={url} target="_blank" rel="noreferrer">{part}</a> : part;
  });
}

function containsMention(body, label) {
  let offset = body.indexOf(label);
  while (offset !== -1) {
    const before = body[offset - 1];
    const after = body[offset + label.length];
    if ((!before || /\s/.test(before)) && (!after || /[\s,.!?;:)}\]]/.test(after))) return true;
    offset = body.indexOf(label, offset + label.length);
  }
  return false;
}

export default function EntityChat({ entityType, entityId, currentUserId }) {
  const [input, setInput] = useState("");
  const [recent, setRecent] = useState({});
  const [selection, setSelection] = useState([]);
  const [suggest, setSuggest] = useState(false);
  const inputRef = useRef(null);
  const endpoint = `/api/chats/${entityType}/${entityId}/messages`;
  const messagesRequest = useApiResource(endpoint);
  const users = useApiResource(suggest ? "/api/users" : null);
  const { pending, error, submit } = useSubmit();
  const conversations = new Map((messagesRequest.data?.items || []).map((message) => [message.message_id, message]));
  for (const message of Object.values(recent)) conversations.set(message.message_id, message);
  const messages = [...conversations.values()].sort((first, second) => Date.parse(first.created_at) - Date.parse(second.created_at));
  const inputLabel = entityType === "task" ? "Сообщение в чат задачи" : "Сообщение в чат сделки";
  const query = suggest ? input.match(/(?:^|\s)@([^@\n]{0,60})$/)?.[1] : undefined;
  const matches = query === undefined ? [] : (users.data?.items || []).filter((user) => (
    user.is_active !== false && user.user_id !== currentUserId && user.full_name.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"))
  )).slice(0, 7);
  const addMessage = (message) => {
    if (message?.message_id) setRecent((old) => ({ ...old, [message.message_id]: message }));
  };

  useWebSocket(true, [`${entityType}:${entityId}`], (event) => {
    if (event.type === "chat_message" && event.entity_type === entityType && event.entity_id === entityId) {
      addMessage(event.message);
    }
  }, messagesRequest.reload);

  useEffect(() => {
    // Подтягиваем сохранённые сообщения, даже если сервер не доставил событие.
    const syncVisible = () => {
      if (document.visibilityState === "visible") messagesRequest.reload();
    };
    const timer = setInterval(syncVisible, 7000);
    document.addEventListener("visibilitychange", syncVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", syncVisible);
    };
  }, [messagesRequest.reload]);

  function selectMention(user) {
    const label = `@${user.full_name}`;
    setInput((current) => `${current.slice(0, current.length - query.length - 1)}${label} `);
    setSelection((current) => [...current.filter((item) => item.id !== user.user_id && item.label !== label), { id: user.user_id, label }]);
    setSuggest(false);
    inputRef.current.focus();
  }

  return (
    <div className="form-stack">
      <div className="chat-messages" aria-live="polite">
        {(messages.length === 0 || messagesRequest.error) && <RequestState request={messagesRequest} empty={!messages.length ? "Сообщений пока нет" : ""} />}
        {messages.map((message) => (
          <div key={message.message_id} className="panel chat-message">
            <div>
              <strong>{message.author_name}</strong>{" "}
              <span className="muted">{formatDateTime(message.created_at)}</span>
            </div>
            <p><ChatBody body={message.body} /></p>
          </div>
        ))}
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        const body = input.trim();
        if (!body) return;
        submit(async () => {
          const mention_user_ids = selection.filter((person) => containsMention(body, person.label)).map((person) => person.id);
          const message = await api(endpoint, { method: "POST", body: { body, mention_user_ids } });
          addMessage(message);
          setSelection([]);
          setInput("");
          setSuggest(false);
          messagesRequest.reload();
        });
      }}>
        <div className="inline-form">
          <input ref={inputRef} className="input" aria-label={inputLabel} placeholder={`${inputLabel}…`} maxLength={4000}
            value={input} disabled={pending} onChange={(event) => {
              const next = event.target.value;
              setInput(next);
              setSuggest(/(?:^|\s)@[^@\n]{0,60}$/.test(next));
            }} />
          <button className="btn btn-primary" disabled={pending || !input.trim()}>Отправить</button>
        </div>
        {query !== undefined && (
          <div className="mention-options" aria-label="Сотрудники для упоминания">
            <RequestState request={users} empty={!matches.length ? "Сотрудники не найдены" : ""} />
            {matches.map((user) => (
              <button type="button" key={user.user_id} className="btn btn-sm" onClick={() => selectMention(user)}>
                {user.full_name}
              </button>
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
