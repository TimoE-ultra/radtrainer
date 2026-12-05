# Startet einen lokalen Webserver: http://localhost:8080
# (Web Bluetooth funktioniert auf localhost auch ohne HTTPS)
python -m http.server 8080 --bind 127.0.0.1 --directory $PSScriptRoot
