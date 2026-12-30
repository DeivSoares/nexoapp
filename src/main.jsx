import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import Login from "./Login.jsx";
import { CookieConsent, LegalPage } from "./Legal.jsx";
import "../app.css";
import "../login.css";

document.documentElement.dataset.theme = "dark";
const path = window.location.pathname;
const Page = path.endsWith("/login.html") ? Login : path.endsWith("/legal.html") ? LegalPage : App;

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <>
      {Page === Login ? <div className="login-page"><Login /></div> : <Page />}
      <CookieConsent />
    </>
  </React.StrictMode>,
);
