import copy
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

import server


class StoreDatabaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.original_database_path = server.DATABASE_PATH
        server.DATABASE_PATH = Path(self.temporary_directory.name) / "test.db"
        server.initialize_database()

    def tearDown(self):
        server.DATABASE_PATH = self.original_database_path
        self.temporary_directory.cleanup()

    def sample_state(self):
        return {
            "departments": ["Snacks"],
            "products": [
                {
                    "id": "product-1", "name": "Test snack", "department": "Snacks",
                    "sku": "", "price": 1.25, "stock": 3, "minStock": 1,
                },
                {
                    "id": "product-2", "name": "Another snack", "department": "Snacks",
                    "sku": "", "price": 2, "stock": 5, "minStock": 2,
                },
            ],
            "sales": [
                {
                    "id": "sale-new", "orderNumber": "S-2",
                    "timestamp": "2026-12-03T10:00:00.000Z", "customer": "New customer",
                    "items": [{
                        "id": "product-1", "name": "Test snack", "sku": "",
                        "quantity": 2, "unitPrice": 1.25, "lineTotal": 2.5,
                    }],
                    "total": 2.5, "cashReceived": 3, "change": 0.5,
                },
                {
                    "id": "sale-old", "orderNumber": "S-1",
                    "timestamp": "2026-12-02T10:00:00.000Z", "customer": "",
                    "items": [{
                        "id": "product-2", "name": "Another snack", "sku": "",
                        "quantity": 1, "unitPrice": 2, "lineTotal": 2,
                    }],
                    "total": 2, "cashReceived": 2, "change": 0,
                },
            ],
        }

    def read_database_state(self):
        with closing(server.connect_database()) as connection:
            return server.read_state(connection)

    def test_round_trip_keeps_blank_skus_and_newest_sale_first(self):
        with closing(server.connect_database()) as connection:
            server.replace_state(connection, self.sample_state())

        saved = self.read_database_state()
        self.assertTrue(saved["initialized"])
        self.assertEqual(["", ""], [product["sku"] for product in saved["products"]])
        self.assertEqual(["sale-new", "sale-old"], [sale["id"] for sale in saved["sales"]])
        self.assertEqual(0.5, saved["sales"][0]["change"])

    def test_invalid_stock_does_not_replace_saved_inventory(self):
        original = self.sample_state()
        with closing(server.connect_database()) as connection:
            server.replace_state(connection, original)

        invalid = copy.deepcopy(original)
        invalid["products"][0]["stock"] = -1
        with closing(server.connect_database()) as connection:
            with self.assertRaises(server.RequestError):
                server.replace_state(connection, invalid)

        saved = self.read_database_state()
        self.assertEqual(3, saved["products"][0]["stock"])
        self.assertEqual(["sale-new", "sale-old"], [sale["id"] for sale in saved["sales"]])


if __name__ == "__main__":
    unittest.main()
