import React from "react";
import { createRoot } from "react-dom/client";
import App from "../../app/page.jsx";
import "../../app/globals.css";
import "../../app/polish.css";
import "../../app/flow.css";
import "../../app/station.css";
createRoot(document.getElementById('root')).render(<App/>);
