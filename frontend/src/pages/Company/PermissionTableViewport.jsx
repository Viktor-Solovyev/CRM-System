import { useLayoutEffect, useRef, useState } from "react";

const INITIAL_METRICS = { xRange: 0, yRange: 0, xThumb: 100, yThumb: 100, frozenWidth: 0, frozenHeight: 0, width: 0 };

function thumbPercent(viewSize, range) {
  return range ? 100 * Math.max(0, viewSize) / (Math.max(0, viewSize) + range) : 100;
}

function readPosition(element) {
  return { x: Math.round(element.scrollLeft), y: Math.round(element.scrollTop) };
}

export default function PermissionTableViewport({ children }) {
  const viewport = useRef(null);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [metrics, setMetrics] = useState(INITIAL_METRICS);

  useLayoutEffect(() => {
    const element = viewport.current;
    const table = element.firstElementChild;
    const header = table.tHead;
    const label = header.rows[0].cells[0];

    function measure() {
      const frozenWidth = label.offsetWidth;
      const frozenHeight = header.offsetHeight;
      const xRange = element.scrollWidth - element.clientWidth;
      const yRange = element.scrollHeight - element.clientHeight;
      setMetrics({
        xRange,
        yRange,
        xThumb: thumbPercent(element.clientWidth - frozenWidth, xRange),
        yThumb: thumbPercent(element.clientHeight - frozenHeight, yRange),
        frozenWidth,
        frozenHeight,
        width: element.clientWidth,
      });
      setPosition(readPosition(element));
    }

    const observer = new ResizeObserver(measure);
    for (const target of [element, table, header, label]) observer.observe(target);
    measure();
    return () => observer.disconnect();
  }, []);

  function scroll(property, nextPosition) {
    const element = viewport.current;
    element[property] = nextPosition;
    setPosition(readPosition(element));
  }

  return (
    <div className="perm-table-frame" style={{
      "--perm-sticky-width": `${metrics.frozenWidth}px`,
      "--perm-sticky-height": `${metrics.frozenHeight}px`,
      "--perm-sticky-width-limit": metrics.width ? `${Math.floor(metrics.width * 0.58)}px` : undefined,
      "--perm-scroll-gutter": metrics.yRange > 0 ? "16px" : "0px",
    }}>
      <div className="perm-table-body">
        <div className="perm-table-wrap" ref={viewport}
          onScroll={(event) => setPosition(readPosition(event.currentTarget))}>
          {children}
        </div>
        {metrics.yRange > 0 && (
          <div className="perm-scrollbar perm-scrollbar-vertical">
            <input type="range" aria-label="Вертикальная прокрутка ролей" aria-orientation="vertical"
              min={0} max={metrics.yRange} value={Math.min(position.y, metrics.yRange)}
              style={{ "--perm-scroll-thumb": `${metrics.yThumb}%` }}
              onChange={(event) => scroll("scrollTop", event.currentTarget.valueAsNumber)} />
          </div>
        )}
      </div>
      {metrics.xRange > 0 && (
        <div className="perm-scrollbar perm-scrollbar-horizontal">
          <input type="range" aria-label="Горизонтальная прокрутка ролей"
            min={0} max={metrics.xRange} value={Math.min(position.x, metrics.xRange)}
            style={{ "--perm-scroll-thumb": `${metrics.xThumb}%` }}
            onChange={(event) => scroll("scrollLeft", event.currentTarget.valueAsNumber)} />
        </div>
      )}
    </div>
  );
}
