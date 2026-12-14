import { useRef, useState } from "react";

export function useSubmit() {
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(action) {
    if (active.current) return;
    active.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure.message || "Не удалось сохранить изменения");
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  return { pending, error, submit };
}
