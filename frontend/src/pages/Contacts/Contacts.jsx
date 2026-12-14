import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import Modal from "../../components/Modal/Modal";
import { toast } from "../../utils/toast";

const EMPTY_FORM = {
  first_name: "",
  last_name: "",
  phone: "",
  email: "",
  position: "",
  messenger: "",
  company_id: "",
  pdn_consent: false,
};

export default function Contacts() {
  const [contacts, setContacts] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [q, setQ] = useState("");
  const [openCreate, setOpenCreate] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [duplicates, setDuplicates] = useState([]);

  const load = useCallback(async () => {
    try {
      const [cData, compData] = await Promise.all([
        api(`/api/contacts?q=${encodeURIComponent(q)}`),
        api("/api/companies"),
      ]);
      setContacts(cData.items || []);
      setCompanies(compData.items || []);
    } catch (err) {
      toast(err.message, "error");
    }
  }, [q]);

  useEffect(() => {
    load();
  }, [load]);

  const checkDuplicates = async () => {
    if (!form.phone && !form.email) return;
    try {
      const res = await api("/api/contacts/check-duplicates", {
        method: "POST",
        body: { phone: form.phone, email: form.email },
      });
      setDuplicates(res.duplicates || []);
    } catch {
      /* необязательная подсказка */
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await api("/api/contacts", {
        method: "POST",
        body: { ...form, company_id: form.company_id || null },
      });
      toast("Клиент добавлен");
      setOpenCreate(false);
      setForm(EMPTY_FORM);
      setDuplicates([]);
      load();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const handleAnonymize = async (contactId) => {
    try {
      await api(`/api/contacts/${contactId}/anonymize`, { method: "POST" });
      toast("Данные клиента обезличены по 152-ФЗ");
      load();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Клиенты</h1>
          <p className="page-sub">Контактные лица с проверкой дублей и учётом 152-ФЗ</p>
        </div>
        <div className="inline-form">
          <input
            className="input input-sm"
            placeholder="Поиск по ФИО, телефону, email..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="btn btn-primary btn-sm" onClick={() => setOpenCreate(true)}>
            + Новый клиент
          </button>
        </div>
      </div>

      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>ФИО</th>
              <th>Организация</th>
              <th>Телефон</th>
              <th>Email</th>
              <th>152-ФЗ</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {contacts.map((c) => (
              <tr key={c.contact_id}>
                <td>
                  <div style={{ fontWeight: 600 }}>{`${c.first_name} ${c.last_name}`.trim()}</div>
                  {c.position && <div className="muted" style={{ fontSize: 12 }}>{c.position}</div>}
                </td>
                <td>{c.company_name || "—"}</td>
                <td className="mono">{c.phone || "—"}</td>
                <td>{c.email || "—"}</td>
                <td>
                  {c.is_anonymized ? (
                    <span className="badge badge-danger">Обезличен</span>
                  ) : c.pdn_consent ? (
                    <span className="badge badge-success">Согласие есть</span>
                  ) : (
                    <span className="badge">Не отмечено</span>
                  )}
                </td>
                <td style={{ textAlign: "right" }}>
                  {!c.is_anonymized && (
                    <button className="btn btn-ghost btn-sm" onClick={() => handleAnonymize(c.contact_id)}>
                      Обезличить
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {contacts.length === 0 && (
              <tr>
                <td colSpan={6} className="muted" style={{ textAlign: "center", padding: 32 }}>
                  Клиенты не найдены
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {openCreate && (
        <Modal title="Новый клиент" onClose={() => setOpenCreate(false)}>
          <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {duplicates.length > 0 && (
              <div className="notice notice-warning">
                Найдены похожие клиенты: {duplicates.map((d) => `${d.first_name} ${d.last_name} (${d.phone || d.email})`).join(", ")}. Вы всё равно можете продолжить создание.
              </div>
            )}
            <div className="field-pair">
              <div className="field">
                <label>Имя *</label>
                <input className="input" value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} required />
              </div>
              <div className="field">
                <label>Фамилия</label>
                <input className="input" value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
              </div>
            </div>
            <div className="field-pair">
              <div className="field">
                <label>Телефон</label>
                <input className="input" value={form.phone} onBlur={checkDuplicates} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div className="field">
                <label>Email</label>
                <input className="input" value={form.email} onBlur={checkDuplicates} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
            </div>
            <div className="field-pair">
              <div className="field">
                <label>Организация</label>
                <select className="select" value={form.company_id} onChange={(e) => setForm({ ...form, company_id: e.target.value })}>
                  <option value="">Без организации</option>
                  {companies.map((comp) => (
                    <option key={comp.company_id} value={comp.company_id}>{comp.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Должность</label>
                <input className="input" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} />
              </div>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={form.pdn_consent} onChange={(e) => setForm({ ...form, pdn_consent: e.target.checked })} />
              Получено согласие на обработку персональных данных (152-ФЗ)
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
              <button type="button" className="btn" onClick={() => setOpenCreate(false)}>Отмена</button>
              <button type="submit" className="btn btn-primary">Создать</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
