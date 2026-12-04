import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { isDesktop, takeOpenedFiles } from '../../services/desktop.js';

/**
 * Desktop app: a .tex file opened with TexOwl (double-click, "Open with",
 * dropped on the app icon) is handed over by the app, at start-up or while
 * TexOwl is running, and opened on the "Opening…" page.
 */
export default function OpenedFilesListener() {
  const navigate = useNavigate();

  useEffect(() => {
    if (!isDesktop()) return undefined;
    const collect = async () => {
      const files = await takeOpenedFiles();
      // Several files at once: open the last one; the others stay on disk untouched.
      if (files.length) navigate('/app/open', { state: { path: files[files.length - 1] } });
    };
    window.texowlFilesOpened = collect;
    collect();
    return () => { if (window.texowlFilesOpened === collect) delete window.texowlFilesOpened; };
  }, [navigate]);

  return null;
}
