#!/bin/bash
# Install additional TeX Live packages

echo "📦 Installing common TeX Live packages..."
sudo apt-get update
sudo apt-get install -y \
    texlive-base \
    texlive-latex-base \
    texlive-latex-extra \
    texlive-latex-recommended \
    texlive-fonts-recommended \
    texlive-bibtex-extra \
    texlive-science \
    latexmk \
    biber

echo "✅ TeX Live packages installed"
echo "   Test: latexmk --version"
latexmk --version
