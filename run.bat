@echo off
rem Lance l'application (double-clic). Cherche Python : lanceur py, Python installe pour l'utilisateur, puis python dans le PATH.
cd /d "%~dp0"
echo Lancement de l'application poker... (la fenetre doit rester ouverte, Ctrl+C pour arreter)
set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY for /d %%D in ("%LOCALAPPDATA%\Python\pythoncore-3*") do set "PY=%%D\python.exe"
if not defined PY for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do set "PY=%%D\python.exe"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY (
  echo Python introuvable. Installe Python 3 depuis python.org puis relance, ou lance : python run.py
  pause
  exit /b 1
)
echo Python : %PY%
%PY% run.py %*
if errorlevel 1 (
  echo.
  echo L'application s'est arretee avec une erreur ^(voir ci-dessus^).
  pause
)
