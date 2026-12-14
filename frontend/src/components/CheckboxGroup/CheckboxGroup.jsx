export default function CheckboxGroup({ label, options, value, onChange }) {
  return (
    <fieldset className="option-group">
      <legend>{label}</legend>
      {options.length === 0 && <p className="muted">Нет вариантов</p>}
      <div className="option-group-items">
        {options.map(({ id, name }) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={value.includes(id)}
              onChange={(event) => onChange(
                event.target.checked ? [...value, id] : value.filter((selected) => selected !== id),
              )}
            />
            {name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
