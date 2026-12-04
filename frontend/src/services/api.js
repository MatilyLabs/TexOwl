import axios from 'axios';

const api = axios.create({
  baseURL: '/api', // Vite proxy handles routing to http://localhost:3001
  headers: {
    'Content-Type': 'application/json',
    // Marks requests from TexOwl's own page; the server requires it for
    // actions that start programs (TeX and package installs).
    'X-TexOwl': '1',
  },
});

export default api;
