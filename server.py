import json
import sqlite3
from contextlib import closing
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent
DATABASE_PATH = ROOT / "store.db"
SCHEMA_PATH = ROOT / "schema.sql"
HOST = "127.0.0.1"
PORT = 8000
MAX_REQUEST_BYTES = 5 * 1024 * 1024
STATIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/styles.css": "styles.css",
    "/app.js": "app.js",
}


class RequestError(ValueError):
    pass


def connect_database():
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize_database():
    with closing(connect_database()) as connection:
        connection.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))


def as_text(value, field, required=True, max_length=500):
    if not isinstance(value, str):
        raise RequestError(f"{field} must be text.")
    value = value.strip()
    if required and not value:
        raise RequestError(f"{field} is required.")
    if len(value) > max_length:
        raise RequestError(f"{field} is too long.")
    return value


def as_integer(value, field, minimum=0):
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise RequestError(f"{field} must be an integer of at least {minimum}.")
    return value


def as_cents(value, field):
    if isinstance(value, bool):
        raise RequestError(f"{field} must be a non-negative amount.")
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise RequestError(f"{field} must be a non-negative amount.") from None
    if not amount.is_finite() or amount < 0:
        raise RequestError(f"{field} must be a non-negative amount.")
    if amount > Decimal("999999999999"):
        raise RequestError(f"{field} is too large.")
    try:
        return int(amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) * 100)
    except InvalidOperation:
        raise RequestError(f"{field} is invalid.") from None


def normalize_state(payload):
    if not isinstance(payload, dict):
        raise RequestError("The request body must be an object.")
    departments = payload.get("departments")
    products = payload.get("products")
    sales = payload.get("sales", [])
    if not isinstance(departments, list) or not isinstance(products, list) or not isinstance(sales, list):
        raise RequestError("Departments, products, and sales must be lists.")

    department_names = []
    department_keys = set()
    for value in departments:
        name = as_text(value, "Department name", max_length=32)
        key = name.casefold()
        if key in department_keys:
            raise RequestError("Department names must be unique.")
        department_keys.add(key)
        department_names.append(name)

    normalized_products = []
    product_ids = set()
    sku_keys = set()
    for value in products:
        if not isinstance(value, dict):
            raise RequestError("Each product must be an object.")
        product_id = as_text(value.get("id"), "Product id", max_length=100)
        if product_id in product_ids:
            raise RequestError("Product ids must be unique.")
        product_ids.add(product_id)
        name = as_text(value.get("name"), "Product name", max_length=60)
        department = as_text(value.get("department"), "Product department", max_length=32)
        if department.casefold() not in department_keys:
            raise RequestError(f"Unknown department: {department}.")
        sku = as_text(value.get("sku", ""), "SKU", required=False, max_length=24)
        if sku:
            sku_key = sku.casefold()
            if sku_key in sku_keys:
                raise RequestError("SKUs must be unique.")
            sku_keys.add(sku_key)
        normalized_products.append({
            "id": product_id,
            "name": name,
            "department": department,
            "sku": sku,
            "price_cents": as_cents(value.get("price"), "Product price"),
            "stock": as_integer(value.get("stock"), "Product stock"),
            "min_stock": as_integer(value.get("minStock"), "Minimum stock"),
        })

    normalized_sales = []
    sale_ids = set()
    order_numbers = set()
    for value in sales:
        if not isinstance(value, dict):
            raise RequestError("Each sale must be an object.")
        sale_id = as_text(value.get("id"), "Sale id", max_length=100)
        order_number = as_text(value.get("orderNumber"), "Receipt number", max_length=100)
        if sale_id in sale_ids or order_number in order_numbers:
            raise RequestError("Sale ids and receipt numbers must be unique.")
        sale_ids.add(sale_id)
        order_numbers.add(order_number)
        items = value.get("items")
        if not isinstance(items, list) or not items:
            raise RequestError("Each sale must contain at least one item.")
        normalized_items = []
        item_total = 0
        for item in items:
            if not isinstance(item, dict):
                raise RequestError("Each sale item must be an object.")
            quantity = as_integer(item.get("quantity"), "Sale quantity", minimum=1)
            unit_price_cents = as_cents(item.get("unitPrice"), "Sale item price")
            line_total_cents = as_cents(item.get("lineTotal"), "Sale line total")
            if line_total_cents != unit_price_cents * quantity:
                raise RequestError("Sale line totals do not match quantity and price.")
            item_total += line_total_cents
            normalized_items.append({
                "product_id": as_text(item.get("id"), "Sale item product id", max_length=100),
                "product_name": as_text(item.get("name"), "Sale item name", max_length=60),
                "sku": as_text(item.get("sku", ""), "Sale item SKU", required=False, max_length=24),
                "quantity": quantity,
                "unit_price_cents": unit_price_cents,
                "line_total_cents": line_total_cents,
            })
        total_cents = as_cents(value.get("total"), "Sale total")
        cash_received_cents = as_cents(value.get("cashReceived"), "Cash received")
        change_cents = as_cents(value.get("change"), "Sale change")
        if item_total != total_cents or cash_received_cents < total_cents:
            raise RequestError("Sale totals or payment do not match the items.")
        if change_cents != cash_received_cents - total_cents:
            raise RequestError("Sale change does not match the payment.")
        normalized_sales.append({
            "id": sale_id,
            "order_number": order_number,
            "sold_at": as_text(value.get("timestamp"), "Sale timestamp", max_length=40),
            "customer": as_text(value.get("customer", ""), "Customer name", required=False, max_length=60),
            "total_cents": total_cents,
            "cash_received_cents": cash_received_cents,
            "change_cents": change_cents,
            "items": normalized_items,
        })

    return {
        "departments": department_names,
        "products": normalized_products,
        "sales": normalized_sales,
    }


def read_state(connection):
    marker = connection.execute(
        "SELECT value FROM app_metadata WHERE key = 'initialized'"
    ).fetchone()
    departments = [
        row["name"] for row in connection.execute(
            "SELECT name FROM departments ORDER BY rowid"
        )
    ]
    products = [
        {
            "id": row["id"],
            "name": row["name"],
            "department": row["department"],
            "sku": row["sku"] or "",
            "price": row["price_cents"] / 100,
            "stock": row["stock"],
            "minStock": row["min_stock"],
        }
        for row in connection.execute(
            "SELECT id, name, department, sku, price_cents, stock, min_stock "
            "FROM products ORDER BY rowid"
        )
    ]
    sales = []
    for row in connection.execute(
        "SELECT id, order_number, sold_at, customer, total_cents, "
        "cash_received_cents, change_cents FROM sales ORDER BY rowid"
    ):
        items = [
            {
                "id": item["product_id"],
                "name": item["product_name"],
                "sku": item["sku"],
                "quantity": item["quantity"],
                "unitPrice": item["unit_price_cents"] / 100,
                "lineTotal": item["line_total_cents"] / 100,
            }
            for item in connection.execute(
                "SELECT product_id, product_name, sku, quantity, "
                "unit_price_cents, line_total_cents FROM sale_items WHERE sale_id = ? ORDER BY id",
                (row["id"],),
            )
        ]
        sales.append({
            "id": row["id"],
            "orderNumber": row["order_number"],
            "timestamp": row["sold_at"],
            "customer": row["customer"],
            "items": items,
            "total": row["total_cents"] / 100,
            "cashReceived": row["cash_received_cents"] / 100,
            "change": row["change_cents"] / 100,
        })
    return {
        "initialized": bool(marker and marker["value"] == "1"),
        "departments": departments,
        "products": products,
        "sales": sales,
    }


def replace_state(connection, payload):
    state = normalize_state(payload)
    with connection:
        connection.execute("DELETE FROM sales")
        connection.execute("DELETE FROM products")
        connection.execute("DELETE FROM departments")
        connection.executemany(
            "INSERT INTO departments (name) VALUES (?)",
            [(name,) for name in state["departments"]],
        )
        connection.executemany(
            "INSERT INTO products "
            "(id, name, department, sku, price_cents, stock, min_stock) "
            "VALUES (:id, :name, :department, :sku, :price_cents, :stock, :min_stock)",
            [
                {**product, "sku": product["sku"] or None}
                for product in state["products"]
            ],
        )
        for sale in state["sales"]:
            connection.execute(
                "INSERT INTO sales "
                "(id, order_number, sold_at, customer, total_cents, "
                "cash_received_cents, change_cents) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    sale["id"], sale["order_number"], sale["sold_at"],
                    sale["customer"], sale["total_cents"],
                    sale["cash_received_cents"], sale["change_cents"],
                ),
            )
            connection.executemany(
                "INSERT INTO sale_items "
                "(sale_id, product_id, product_name, sku, quantity, "
                "unit_price_cents, line_total_cents) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                [
                    (
                        sale["id"], item["product_id"], item["product_name"],
                        item["sku"], item["quantity"], item["unit_price_cents"],
                        item["line_total_cents"],
                    )
                    for item in sale["items"]
                ],
            )
        connection.execute(
            "INSERT INTO app_metadata (key, value) VALUES ('initialized', '1') "
            "ON CONFLICT(key) DO UPDATE SET value = '1'"
        )


class StoreRequestHandler(BaseHTTPRequestHandler):
    server_version = "TindahanLocal/1.0"

    def send_json(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/state":
            try:
                with closing(connect_database()) as connection:
                    self.send_json(200, read_state(connection))
            except sqlite3.Error:
                self.log_error("SQLite read failed")
                self.send_json(500, {"error": "Could not read the SQLite database."})
            return

        filename = STATIC_FILES.get(path)
        if filename is None:
            self.send_error(404)
            return
        file_path = ROOT / filename
        try:
            content = file_path.read_bytes()
        except OSError:
            self.send_error(404)
            return
        content_type = "text/html; charset=utf-8" if filename.endswith(".html") else (
            "text/css; charset=utf-8" if filename.endswith(".css") else
            "text/javascript; charset=utf-8"
        )
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)

    def do_PUT(self):
        if urlsplit(self.path).path != "/api/state":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_REQUEST_BYTES:
                raise RequestError("Request body must be between 1 byte and 5 MB.")
            payload = json.loads(self.rfile.read(length))
            with closing(connect_database()) as connection:
                replace_state(connection, payload)
            self.send_json(200, {"saved": True})
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_json(400, {"error": "Request body must contain valid JSON."})
        except RequestError as error:
            self.send_json(400, {"error": str(error)})
        except (sqlite3.Error, TypeError, ValueError):
            self.log_error("SQLite write failed")
            self.send_json(500, {"error": "Could not save the SQLite database."})

    def log_message(self, message, *args):
        print("%s - %s" % (self.address_string(), message % args))


def main():
    initialize_database()
    server = ThreadingHTTPServer((HOST, PORT), StoreRequestHandler)
    print(f"Sari-sari store is running at http://{HOST}:{PORT}")
    print(f"SQLite database: {DATABASE_PATH}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping local store server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
