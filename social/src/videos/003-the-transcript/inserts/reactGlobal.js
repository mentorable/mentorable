import * as React from "react";

// The app's ui/Icons.jsx builds its icons at module scope with JSX, and this
// bundler compiles JSX to React.createElement against a global React that
// Remotion only sets once its own entry runs, after our modules load. Import
// this first, before anything that pulls in Icons.jsx.
if (typeof globalThis.React === "undefined") globalThis.React = React;
