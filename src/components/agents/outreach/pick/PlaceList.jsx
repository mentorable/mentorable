import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import PlaceBlock from "./PlaceBlock.jsx";
import { countDepartments, splitColumns } from "./places.js";

// The places in columns. The list is cut into runs of near equal height, so
// the first column holds the first places, the next one carries on, and the
// order on screen is the order in the page for the keyboard and a screen
// reader. The cut is made once from the blocks' real heights (and again only
// when the number of columns changes), so nothing moves while ticking.

const GAP = 14;

const PlaceList = memo(function PlaceList({ places, people, ticked, drafted, perDepartment, cols, ...rest }) {
  const per = useMemo(() => countDepartments(people, ticked, drafted), [people, ticked, drafted]);
  const root = useRef(null);
  const blocks = useRef(new Map());
  // Before they are measured, a block is about as tall as its people.
  const [heights, setHeights] = useState(null);
  const starts = useMemo(() => splitColumns(
    heights?.length === places.length ? heights : places.map((p) => 70 + p.people.length * 90), cols), [heights, places, cols]);

  useLayoutEffect(() => {
    if (cols > 1) setHeights(places.map((p) => (blocks.current.get(p.key)?.offsetHeight || 0) + GAP));
  }, [places, cols]);

  // A block that changes columns is drawn again, which drops the keyboard's
  // place when the window is resized: put it back.
  const held = useRef(null);
  useEffect(() => {
    const keep = (e) => { held.current = e.target.id || null; };
    // Forgotten a moment later, so a block taken off the page for its new
    // column (which also drops the focus) is back first.
    const gone = () => setTimeout(() => { if (document.activeElement === document.body) held.current = null; });
    const box = root.current;
    box.addEventListener("focusin", keep);
    box.addEventListener("focusout", gone);
    return () => { box.removeEventListener("focusin", keep); box.removeEventListener("focusout", gone); };
  }, []);
  useLayoutEffect(() => {
    if (held.current && document.activeElement === document.body) document.getElementById(held.current)?.focus({ preventScroll: true });
  }, [starts]);

  const folds = cols === 1;
  const firstFold = places.find((p) => p.people.length > 1)?.key;
  return (
    <div ref={root} style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: GAP, alignItems: "start" }}>
      {starts.map((from, i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", gap: folds ? 8 : GAP, minWidth: 0 }}>
          {places.slice(from, starts[i + 1] ?? places.length).map((place) => (
            <div key={place.key} ref={(el) => { if (el) blocks.current.set(place.key, el); else blocks.current.delete(place.key); }}>
              <PlaceBlock place={place} ticked={ticked} drafted={drafted} per={per} perDepartment={perDepartment}
                folds={folds} startOpen={place.key === firstFold} {...rest} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
});

export default PlaceList;
