import { useEffect, useRef, useState } from "react";

export default function PermissionTableViewport({ children }) {
  const viewport = useRef(null);
  const [position, setPosition] = useState(0);
  const [metrics, setMetrics] = useState({ range: 0, thumbWidth: 100, nativeHeight: 0 });

  useEffect(() => {
    const element = viewport.current;
    function measure() {
      setMetrics({
        range: element.scrollWidth - element.clientWidth,
        thumbWidth: element.scrollWidth ? 100 * element.clientWidth / element.scrollWidth : 100,
        nativeHeight: element.offsetHeight - element.clientHeight,
      });
      setPosition(Math.round(element.scrollLeft));
    }

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(element.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, []);

  return (
    <div className="perm-table-frame">
      <div className="perm-table-wrap" ref={viewport}
        onScroll={(event) => setPosition(Math.round(event.currentTarget.scrollLeft))}>
        {children}
      </div>
      {metrics.range > 0 && (
        <div className="perm-scrollbar" style={{ marginTop: -metrics.nativeHeight }}>
          <input type="range" aria-label="Горизонтальная прокрутка ролей"
            min={0} max={metrics.range} value={Math.min(position, metrics.range)}
            style={{ "--perm-scroll-thumb": `${metrics.thumbWidth}%` }}
            onChange={(event) => {
              const nextPosition = event.currentTarget.valueAsNumber;
              viewport.current.scrollLeft = nextPosition;
              setPosition(nextPosition);
            }} />
        </div>
      )}
    </div>
  );
}
