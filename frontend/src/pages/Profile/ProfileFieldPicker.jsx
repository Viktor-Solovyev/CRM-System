import { useState } from "react";
import Modal from "../../components/Modal/Modal";
import { useSubmit } from "../../hooks/useSubmit";
import { profileSections, selectableFields } from "./profileFields";

const pickerColumns = [["work", "skills"], ["contacts", "links"], ["personal", "story", "interests", "documents"]];

export default function ProfileFieldPicker({ profile, onSave, onClose }) {
  const [selected, setSelected] = useState(() => new Set(profile.profile_fields ?? []));
  const { pending, error, submit } = useSubmit();
  const everyField = selectableFields.every(({ id }) => selected.has(id));
  const close = () => { if (!pending) onClose(); };

  function toggle(id) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <Modal title="Выбор полей профиля" onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          await onSave({ profile_fields: selectableFields.map(({ id }) => id).filter((id) => selected.has(id)) });
          onClose();
        });
      }}>
        <fieldset className="form-fieldset form-stack" disabled={pending}>
          <p className="muted">Выберите нужные поля, затем заполните их через «Редактировать». Данные для документов заполняются в одноимённой вкладке и видны только вам.</p>
          <div className="profile-picker">
            {pickerColumns.map((sections) => (
              <div className="profile-picker-column" key={sections[0]}>
                {sections.map((id) => (
                  <fieldset className="profile-picker-group" key={id}>
                    <legend>{id === "documents" ? "Документы" : profileSections[id].title}</legend>
                    {profileSections[id].fields.filter((field) => !field.fixed).map((field) => (
                      <label className="check-label" key={field.id}>
                        <input type="checkbox" checked={selected.has(field.id)} onChange={() => toggle(field.id)} />
                        {field.label}
                      </label>
                    ))}
                  </fieldset>
                ))}
              </div>
            ))}
          </div>
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          <div className="profile-picker-footer">
            <label className="check-label">
              <input type="checkbox" checked={everyField}
                onChange={() => setSelected(new Set(everyField ? [] : selectableFields.map(({ id }) => id)))} />
              Выбрать все
            </label>
            <div className="form-actions">
              <button type="button" className="btn" onClick={close}>Отмена</button>
              <button className="btn btn-primary">{pending ? "Сохранение…" : "Сохранить выбор"}</button>
            </div>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
