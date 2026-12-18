import { useEffect, useState } from "react";
import Avatar from "../../components/Avatar/Avatar";
import Modal from "../../components/Modal/Modal";
import { useSubmit } from "../../hooks/useSubmit";
import { ageLabel, todayInputDate } from "./employeeDate";
import { fieldValue, fieldsFor, isEditable, profileSections, publicSections } from "./profileFields";

const MAX_AVATAR_BYTES = 330_000;

async function resizeAvatar(file) {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("Не удалось открыть фотографию.");
  });
  try {
    const scale = Math.min(1, 384 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
  } finally {
    image.close();
  }
}

async function readAvatar(file) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new Error("Выберите фотографию в формате PNG, JPEG или WebP.");
  }
  const upload = file.size > MAX_AVATAR_BYTES ? await resizeAvatar(file) : file;
  if (!upload || upload.size > MAX_AVATAR_BYTES) {
    throw new Error("Не удалось уменьшить фотографию. Выберите файл меньшего размера.");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Не удалось открыть фотографию."));
    reader.readAsDataURL(upload);
  });
}

function EditorField({ field, draft, shareBirthDate, setShareBirthDate, setValue }) {
  const { id, label, type, max } = field;
  const bind = { value: draft[id], onChange: (event) => setValue(id, event.target.value) };
  const birth = id === "birth_date";
  return (
    <div className={`profile-editor-field${type === "textarea" ? " full-field" : ""}`}>
      <label className="field">{label}
        {type === "textarea"
          ? <textarea className="textarea" maxLength={max} {...bind} />
          : <input className="input" type={type === "tags" ? "text" : type || "text"}
            maxLength={max ?? (type === "url" ? 2083 : undefined)} max={birth ? todayInputDate() : undefined}
            placeholder={type === "url" ? "https://" : type === "tags" ? "Перечислите через запятую" : undefined} {...bind} />}
      </label>
      {birth && <div className="profile-birthday-options">
        <div className="muted">Возраст <output id="profile-age">{ageLabel(draft.birth_date) || "—"}</output></div>
        <label className="check-label">
          <input type="checkbox" checked={Boolean(draft.birth_date && shareBirthDate)}
            disabled={!draft.birth_date} onChange={(event) => setShareBirthDate(event.target.checked)} />
          Показывать дату рождения и возраст коллегам
        </label>
      </div>}
    </div>
  );
}

export default function ProfileEditor({ profile, section, onSave, onClose }) {
  const editAll = section === "all";
  const groups = (editAll ? publicSections : [section]).map((id) => ({
    title: profileSections[id].title,
    fields: fieldsFor(profile, id).filter(isEditable),
  })).filter(({ fields }) => fields.length);
  const fields = groups.flatMap((group) => group.fields);
  const [draft, setDraft] = useState(() => Object.fromEntries(fields.map(({ id }) => [id, fieldValue(profile, id)])));
  const [name, setName] = useState(profile.full_name);
  const [avatar, setAvatar] = useState(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [shareBirthDate, setShareBirthDate] = useState(Boolean(profile.share_birth_date));
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };
  const setValue = (id, value) => setDraft((current) => ({ ...current, [id]: value }));

  useEffect(() => {
    if (avatar) return () => URL.revokeObjectURL(avatar.preview);
  }, [avatar]);

  function save(event) {
    event.preventDefault();
    submit(async () => {
      const patch = {};
      const details = {};
      if (editAll && name.trim() !== profile.full_name) patch.full_name = name.trim();
      if (avatar) patch.avatar = await readAvatar(avatar.file);
      else if (removeAvatar) patch.avatar = "";
      for (const { id, main, type } of fields) {
        const value = draft[id].trim();
        if (value === fieldValue(profile, id)) continue;
        const destination = main ? patch : details;
        destination[id] = value || (["date", "url"].includes(type) ? null : "");
      }
      if ("birth_date" in draft) {
        const share = Boolean(draft.birth_date && shareBirthDate);
        if (share !== Boolean(profile.share_birth_date)) patch.share_birth_date = share;
      }
      if (Object.keys(details).length) patch.profile_data = details;
      if (Object.keys(patch).length) await onSave(patch);
      onClose();
    });
  }

  return (
    <Modal title={editAll ? "Редактировать профиль" : profileSections[section].title} onClose={close}>
      <form className="form-stack" onSubmit={save}>
        <fieldset className="form-fieldset form-stack" disabled={pending}>
          {editAll && <div className="field-pair">
            <label className="field">ФИО
              <input className="input" autoComplete="name" required minLength={2} maxLength={200}
                value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <div className="field">
              <div className="profile-photo-input">
                <Avatar name={name} src={removeAvatar ? "" : avatar?.preview ?? profile.avatar} size={48} />
                <label className="field">Фотография
                  <input className="input profile-file" type="file" accept="image/png,image/jpeg,image/webp"
                    onChange={(event) => {
                      const file = event.currentTarget.files[0];
                      setAvatar(file ? { file, preview: URL.createObjectURL(file) } : null);
                      setRemoveAvatar(false);
                    }} />
                </label>
              </div>
              {profile.avatar && !avatar && <label className="check-label">
                <input type="checkbox" checked={removeAvatar} onChange={(event) => setRemoveAvatar(event.target.checked)} /> Удалить фотографию
              </label>}
            </div>
          </div>}
          {groups.map((group) => (
            <fieldset className="form-fieldset form-stack profile-editor-group" key={group.title}>
              {editAll && <legend>{group.title}</legend>}
              <div className="field-pair">
                {group.fields.map((field) => <EditorField key={field.id} field={field} draft={draft}
                  shareBirthDate={shareBirthDate} setShareBirthDate={setShareBirthDate} setValue={setValue} />)}
              </div>
            </fieldset>
          ))}
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn" onClick={close}>Отмена</button>
            <button className="btn btn-primary">{pending ? "Сохранение…" : "Сохранить"}</button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
