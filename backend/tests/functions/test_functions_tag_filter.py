"""The Functions tag filter matches any picked tag (REQ-5.2.1.36)."""

from fastapi.testclient import TestClient

from wavecore.api.services.functions import service as function_service

from .conftest import make_function_payload


class TestFunctionsTagFilter:
    """Two picked tags list the Functions with either tag."""

    def test_the_endpoint_lists_functions_with_any_picked_tag(self, client: TestClient) -> None:
        for name, tags in (("a", ["red"]), ("b", ["blue"]), ("c", ["red", "blue"]), ("d", [])):
            assert client.post(
                "/functions", json=make_function_payload(name=name, tags=tags)
            ).is_success
        assert {row["name"] for row in client.get("/functions").json()["data"]} == {
            "a",
            "b",
            "c",
            "d",
        }

        response = client.get("/functions?tags=red,blue")

        assert {row["name"] for row in response.json()["data"]} == {"a", "b", "c"}

    def test_the_service_lists_functions_with_any_picked_tag(self, client: TestClient) -> None:
        for name, tags in (("east", ["eu"]), ("west", ["us"]), ("north", ["apac"])):
            client.post("/functions", json=make_function_payload(name=name, tags=tags))

        listed = function_service.list_functions(tags=["eu", "us"])

        assert {row["name"] for row in listed["data"]} == {"east", "west"}
