#!/bin/bash
# TexOwl — First-time setup script

set -e
echo "🔬 TexOwl Setup"
echo "=================="

# Check Node.js
if ! command -v node &> /dev/null; then
    echo "❌ Node.js not found. Install Node.js >= 18: https://nodejs.org"
    exit 1
fi
echo "✅ Node.js $(node -v)"

# Check LaTeX
if ! command -v latexmk &> /dev/null; then
    echo "⚠️  latexmk not found. Install TeX Live: sudo apt install texlive-full"
    echo "   (Compilation will not work without it)"
fi

# Install backend dependencies
echo "📦 Installing backend dependencies..."
cd backend && npm install && cd ..

# Install frontend dependencies
echo "📦 Installing frontend dependencies..."
cd frontend && npm install && cd ..

# Create .env if it doesn't exist
if [ ! -f backend/.env ]; then
    cp backend/.env.example backend/.env
    echo "📝 Created backend/.env from template"
fi

# Create data directories
mkdir -p backend/data/projects backend/data/builds

echo ""
echo "✅ Setup complete!"
echo ""
echo "To start developing:"
echo "  Terminal 1: cd backend && npm run dev"
echo "  Terminal 2: cd frontend && npm run dev"
echo "  Open: http://localhost:5173"
