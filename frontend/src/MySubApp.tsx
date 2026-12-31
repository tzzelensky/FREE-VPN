import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import MySubPage from "./pages/MySubPage";

const WEBAPP_FONTS =
  "https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&display=swap";

function useWebAppFonts() {
  useEffect(() => {
    const id = "webapp-dm-sans";
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = WEBAPP_FONTS;
    link.media = "print";
    link.onload = () => {
      link.media = "all";
    };
    document.head.appendChild(link);
  }, []);
}

export default function MySubApp() {
  useWebAppFonts();
  return (
    <Routes>
      <Route path="/mysub" element={<MySubPage />} />
      <Route path="/mysub/:tgId" element={<MySubPage />} />
      <Route path="*" element={<Navigate to="/mysub" replace />} />
    </Routes>
  );
}
