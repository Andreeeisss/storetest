# Tindahan

A local sari-sari store inventory and checkout app backed by SQLite.

## Run it

1. Install Python 3.12 or newer.
2. Double-click `start_server.bat`, or run `python server.py` from this folder.
3. Open <http://127.0.0.1:8000> in your browser.
4. Keep the server window open while using the app. Press Ctrl+C in that window to stop it.

On first launch, the app imports browser-saved inventory when it is available to that browser origin; otherwise it initializes the sample catalog. Data is then stored in `store.db` on this computer. The server listens only on `127.0.0.1`; it is not exposed to your network. `schema.sql` defines departments, products, sales, and sale items.
