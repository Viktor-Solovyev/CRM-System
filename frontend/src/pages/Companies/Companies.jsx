import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import Modal from "../../components/Modal/Modal";
import { toast } from "../../utils/toast";

const EMPTY_COMPANY = {
  name: "",
  inn: "",
  kpp: "",
  ogrn: "",
  legal_address: "",
  bik: "",
  bank_account: "",
  signatory_name: "",
  phone: "",
  email: "",
};

export default function Companies() {
  const [companies, setCompanies] = useState([]);
  const [q, setQ] = useState("");
  const [openCreate, setOpenCreate] = useState(false);
  const [form, setForm] = useState(EMPTY_COMPANY);
  const [duplicates, setDuplicates] = useState([]);

  const load = useCallback(async () => {
    try {
      const data = await api(`/api/companies?q=${encodeURIComponent(q)}`);
      setCompanies(data.items || []);
    } catch (err) {
      toast(err.message, "error");
    }
  }, [q]);

  useEffect(() => {
    load();
  }, [load]);

  const checkDuplicates = async () => {
    if (!form.name && !form.inn) return;
    try {
      const res = await api("/api/companies/check-duplicates", {
        method: "POST",
        body: { name: form.name, inn: form.inn },
      });
      setDuplicates(res.duplicates || []);
    } catch {
      /* ignore */
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await api("/api/companies", { method: "POST", body: form });
      toast("Организация создана");
      setOpenCreate(false);
      setForm(EMPTY_COMPANY);
      setDuplicates([]);
      load();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Организации</h1>
          <p className="page-sub">Юридические и банковские реквизиты контрагентов</p>
        </div>
        <div className="inline-form">
          <input
            className="input input-sm"
            placeholder="Поиск по названию или ИНН..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="btn btn-primary btn-sm" onClick={() => setOpenCreate(true)}>
            + Новая организация
          </button>
        </div>
      </div>

      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Название</th>
              <th>ИНН / КПП</th>
              <th>Телефон</th>
              <th>Подписант</th>
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.company_id}>
                <td>
                  <div style={{ fontWeight: 600 }}>{c.name}</div>
                  {c.legal_address && <div className="muted" style={{ fontSize: 12 }}>{c.legal_address}</div>}
                </td>
                <td className="mono">{[c.inn, c.kpp].filter(Boolean).join(" / ") || "—"}</td>
                <td className="mono">{c.phone || "—"}</td>
                <td>{c.signatory_name || "—"}</td>
              </tr>
            ))}
            {companies.length === 0 && (
              <tr>
                <td colSpan={4} className="muted" style={{ textAlign: "center", padding: 32 }}>
                  Организации не найдены
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {openCreate && (
        <Modal title="Новая организация" width={640} onClose={() => setOpenCreate(false)}>
          <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {duplicates.length > 0 && (
              <div className="notice notice-warning">
                Похожие организации: {duplicates.map((d) => `${d.name} (ИНН ${d.inn || "—"})`).join(", ")}.
              </div>
            )}
            <div className="field">
              <label>Название организации *</label>
              <input className="input" value={form.name} onBlur={checkDuplicates} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div className="field-pair">
              <div className="field">
                <label>ИНН</label>
                <input className="input" value={form.inn} onBlur={checkDuplicates} onChange={(e) => setForm({ ...form, inn: e.target.value })} />
              </div>
              <div className="field">
                <label>КПП</label>
                <input className="input" value={form.kpp} onChange={(e) => setForm({ ...form, kpp: e.target.value })} />
              </div>
            </div>
            <div className="field-pair">
              <div className="field">
                <label>ОГРН</label>
                <input className="input" value={form.ogrn} onChange={(e) => setForm({ ...form, ogrn: e.target.value })} />
              </div>
              <div className="field">
                <label>БИК</label>
                <input className="input" value={form.bik} onChange={(e) => setForm({ ...form, bik: e.target.value })} />
              </div>
            </div>
            <div className="field-pair">
              <div className="field">
                <label>Расчётный счёт</label>
                <input className="input" value={form.bank_account} onChange={(e) => setForm({ ...form, bank_account: e.target.value })} />
              </div>
              <div className="field">
                <label>Подписант</label>
                <input className="input" value={form.signatory_name} onChange={(e) => setForm({ ...form, signatory_name: e.target.value })} />
              </div>
            </div>
            <div className="field">
              <label>Юридический адрес</label>
              <input className="input" value={form.legal_address} onChange={(e) => setForm({ ...form, legal_address: e.target.value })} />
            </div>
            <div className="field-pair">
              <div className="field">
                <label>Телефон</label>
                <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div className="field">
                <label>Email</label>
                <input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
            </div>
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
