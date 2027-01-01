"""Early warning when the core Roborock integration changes its internals."""

import asyncio
import importlib
import inspect
import json
import re
from collections.abc import Callable
from dataclasses import fields
from datetime import timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.roborock import binary_sensor as binary_sensor_module
from homeassistant.components.roborock import button as button_module
from homeassistant.components.roborock import const as core_const
from homeassistant.components.roborock import image as image_module
from homeassistant.components.roborock.coordinator import (
    RoborockCoordinators,
    RoborockDataUpdateCoordinator,
    RoborockWetDryVacUpdateCoordinator,
)
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from roborock import (
    RoborockDockErrorCode,
    RoborockErrorCode,
    RoborockInCleaning,
    RoborockStateCode,
    WashTowelModes,
)
from roborock.data import HomeDataDevice
from roborock.data.code_mappings import RoborockProductNickname
from roborock.data.v1 import (
    RoborockDockDustCollectionModeCode,
    RoborockDockTypeCode,
)
from roborock.data.v1.v1_containers import (
    AppInitStatusLocalInfo,
    ChildLockStatus,
    DnDTimer,
    FlowLedStatus,
    LedStatus,
    MultiMapsList,
    MultiMapsListMapInfo,
    SmartWashParams,
    StatusV2,
    ValleyElectricityTimer,
)
from roborock.device_features import (
    PRODUCT_FEATURE_MAP,
    DeviceFeatures,
    NewFeatureStrBit,
    ProductFeatures,
    RoborockDockFeatures,
)
from roborock.devices.device import RoborockDevice
from roborock.devices.rpc import v1_channel
from roborock.devices.rpc.a01_channel import send_decoded_command
from roborock.devices.traits.a01 import A01Api, DyadApi, convert_dyad_value
from roborock.devices.traits.v1 import PropertiesApi
from roborock.devices.traits.v1.clean_summary import (
    CleanSummaryConverter,
    CleanSummaryTrait,
)
from roborock.devices.traits.v1.command import CommandTrait
from roborock.devices.traits.v1.common import merge_trait_values
from roborock.devices.traits.v1.consumeable import (
    ConsumableAttribute,
    ConsumableTrait,
)
from roborock.devices.traits.v1.device_features import DeviceFeaturesTrait
from roborock.devices.traits.v1.dust_collection_mode import DustCollectionModeTrait
from roborock.devices.traits.v1.home import HomeTrait
from roborock.devices.traits.v1.map_content import MapContent, MapContentTrait
from roborock.devices.traits.v1.maps import MapsTrait
from roborock.devices.traits.v1.obstacle_photos import (
    ObstaclePhotoTrait,
    parse_photo_data,
)
from roborock.devices.traits.v1.volume import SoundVolume
from roborock.devices.traits.v1.wash_towel_mode import WashTowelModeTrait
from roborock.devices.transport import local_channel, mqtt_channel
from roborock.exceptions import (
    RoborockException,
    RoborockInvalidStatus,
    RoborockUnsupportedFeature,
)
from roborock.mqtt import health_manager, roborock_session
from roborock.mqtt.roborock_session import RoborockMqttSession
from roborock.mqtt.session import MqttParams
from roborock.protocols.a01_protocol import (
    decode_rpc_response as decode_a01_response,
)
from roborock.protocols.a01_protocol import encode_mqtt_payload
from roborock.protocols.v1_protocol import (
    RequestMessage,
    SecurityData,
    create_blob_response_decoder,
    create_map_response_decoder,
    decode_data_protocol_message,
    decode_rpc_response,
)
from roborock.roborock_message import (
    RoborockDataProtocol,
    RoborockDyadDataProtocol,
    RoborockMessage,
    RoborockMessageProtocol,
)
from roborock.roborock_typing import RoborockCommand
from roborock.testing.channel import FakeChannel
from vacuum_map_parser_base.map_data import MapData

from custom_components.roborock_dashboard import source as source_module
from custom_components.roborock_dashboard.activity import tells_task
from custom_components.roborock_dashboard.const import (
    PAUSE_AFTER_TIMEOUTS,
    SEND_ONCE_SECONDS,
)
from custom_components.roborock_dashboard.control import (
    ORDER_COMMAND,
    PART_FIELDS,
    RESET_COMMAND,
)
from custom_components.roborock_dashboard.live import dock_work_codes
from custom_components.roborock_dashboard.manager import device_model
from custom_components.roborock_dashboard.parsing.clean_modes import (
    CUSTOM_MODE_UNSUPPORTED_MODELS,
    SOFT_CLEAN_MODE_MODELS,
    CleanModeFeatures,
    CleanStatus,
    product_nickname,
)
from custom_components.roborock_dashboard.parsing.device_settings import (
    DEVICE_SETTINGS,
    PHOTO_CONSENT_PRODUCTS,
    DeviceFacts,
    DeviceValues,
)
from custom_components.roborock_dashboard.parsing.dock_task import WASHING_STATES
from custom_components.roborock_dashboard.parsing.wet_dry import (
    PART_LIFE_MINUTES,
    WetDryDp,
)
from custom_components.roborock_dashboard.parsing.wet_dry_commands import WRITABLE
from custom_components.roborock_dashboard.source import (
    DEVICE_READS,
    FEATURE_CLEAN_MOTOR_MODE,
    FEATURE_SEGMENT_CLEAN_OPTIONS,
    WET_DRY_SCHEDULE_DP,
    RawCommandSource,
    RobotTimeout,
    WetDrySource,
    robot_answered,
)
from tests.live_helpers import core_device_info

DEVICE_MANAGER = "roborock.devices.device_manager"

coordinator_module = pytest.importorskip(
    "homeassistant.components.roborock.coordinator"
)


def test_core_coordinator_exposes_expected_attributes() -> None:
    source = inspect.getsource(coordinator_module.RoborockDataUpdateCoordinator)
    for attribute in ("duid", "device_info", "properties_api"):
        assert attribute in source, f"core coordinator no longer provides {attribute}"
    # The v1 list lives on the runtime_data container, a property in current core.
    assert isinstance(coordinator_module.RoborockCoordinators.v1, property)


def test_core_refreshes_its_map_as_the_dock_map_refresh_expects() -> None:
    # After a clean the manager calls core's ``update_map`` once, unless core's
    # ``last_home_update`` (set after a map refresh succeeded) is newer; core's
    # image takes that time as the picture's.
    coordinator = coordinator_module.RoborockDataUpdateCoordinator
    assert inspect.iscoroutinefunction(coordinator.update_map)
    assert list(inspect.signature(coordinator.update_map).parameters) == ["self"]
    assert inspect.iscoroutinefunction(coordinator.async_refresh)
    assert re.search(
        r"self\.last_home_update\b[^=\n]*=", inspect.getsource(coordinator.__init__)
    )
    update = inspect.getsource(coordinator.update_map)
    assert re.search(
        r"await self\.properties_api\.home\.discover_home\(\)\s*"
        r"await self\.properties_api\.home\.refresh\(\)",
        update,
    )
    assert re.search(r"else:\s*self\.last_home_update = dt_util\.utcnow\(\)", update)
    assert "self.coordinator.last_home_update" in inspect.getsource(image_module)


def test_library_discovers_the_home_only_without_its_cache() -> None:
    # The guard of the dock map refresh: ``discover_home`` skips the discovery
    # (which switches the maps one after the other with ``load_multi_map``) when
    # the persisted cache holds the maps; the manager asks only while core holds
    # the info and content of every map the robot lists, by these properties.
    discover = inspect.getsource(HomeTrait.discover_home)
    assert "if device_cache_data and device_cache_data.home_map_info:" in discover
    build = inspect.getsource(HomeTrait._build_home_map_info)
    assert "set_current_map(" in build
    assert isinstance(HomeTrait.home_map_info, property)
    assert isinstance(HomeTrait.home_map_content, property)
    assert "map_info" in {field.name for field in fields(MultiMapsList)}
    assert "map_flag" in {field.name for field in fields(MultiMapsListMapInfo)}
    # The library's decorator makes the class a factory: look at an instance.
    maps = type(MapsTrait(SimpleNamespace()))
    assert "LOAD_MULTI_MAP" in inspect.getsource(maps.set_current_map)


def test_core_names_the_image_entity_of_a_map_as_the_lookup_expects() -> None:
    # The manager finds the entity by core's unique_id and confirms the map by
    # the ``map_flag`` of the entity object; both are core's own scheme.
    source = inspect.getsource(image_module)
    assert re.search(r"duid_slug\}_map_\{map_name\}", source)
    assert re.search(r"self\.map_flag\s*=\s*map_flag", source)
    assert re.search(r"map_name\s*=\s*map_name or f.Map \{map_flag\}", source)


def test_core_routine_buttons_are_told_apart_as_the_card_expects() -> None:
    # The card takes for a routine every button of core's on the vacuum's device
    # that has no translation key and no category (card/src/data/routines.ts).
    # Core builds a routine's button with its id and name only ...
    assert re.search(
        r"ButtonEntityDescription\(\s*key=str\(routine\.id\),"
        r"\s*name=routine\.name,\s*\)",
        inspect.getsource(button_module.async_setup_entry),
    )
    routine = inspect.getsource(button_module.RoborockRoutineButtonEntity)
    assert "_attr_translation_key" not in routine
    assert "_attr_entity_category" not in routine
    assert "coordinator.device_info" in routine  # the vacuum's device
    # ... while each of its other buttons has a translation key.
    others = (
        *button_module.CONSUMABLE_BUTTON_DESCRIPTIONS,
        button_module.RESOLVE_DOCK_ERROR_BUTTON_DESCRIPTION,
        *button_module.ZEO_BUTTON_DESCRIPTIONS,
        *button_module.Q10_BUTTON_DESCRIPTIONS,
    )
    assert all(description.translation_key for description in others)


def test_core_has_the_dock_sensor_of_the_cleaning_solution() -> None:
    # The card finds it by this translation key and reads ``on`` as empty or not
    # installed, which core cannot tell apart (card/src/data/facts.ts).
    descriptions = {
        description.translation_key: description
        for description in binary_sensor_module.BINARY_SENSOR_DESCRIPTIONS
    }
    fluid = descriptions["clean_fluid_empty"]
    assert fluid.is_dock_entity
    assert "CleanFluidStatus.empty_not_installed" in inspect.getsource(
        binary_sensor_module
    )


def test_core_still_announces_new_coordinators_by_dispatcher_signal() -> None:
    # Core adds coordinators after the entry is loaded and announces each one on
    # this signal; the integration attaches to vacuums through it.
    package = importlib.import_module("homeassistant.components.roborock")
    assert "roborock_coordinator_added_" in inspect.getsource(package)


def test_core_v1_coordinator_notifies_listeners_on_polls_and_pushes() -> None:
    # The live timeline is triggered by ``async_add_listener``: Home Assistant's
    # coordinator calls it after every poll, and core feeds device pushes into it.
    coordinator = coordinator_module.RoborockDataUpdateCoordinator
    assert issubclass(coordinator, DataUpdateCoordinator)
    assert "async_set_updated_data" in inspect.getsource(coordinator)


def test_library_offers_the_obstacle_photos_as_the_source_reads_them() -> None:
    assert hasattr(PropertiesApi, "obstacle_photos")
    for name in ("get_enabled", "rpc_channel", "blob_rpc_channel"):
        assert hasattr(ObstaclePhotoTrait, name), f"the photo trait lost {name}"
    assert callable(parse_photo_data)
    assert RoborockCommand.GET_PHOTO == "get_photo"
    assert isinstance(HomeTrait.home_map_content, property)
    # Set per instance, not on the class.
    data = MapData()
    assert hasattr(data, "obstacles_with_photo")
    assert hasattr(data, "ignored_obstacles_with_photo")


def _sets(function: object, *attributes: str) -> None:
    source = inspect.getsource(function)
    for name in attributes:
        assert re.search(rf"self\.{name}\s*=", source), f"no {name} any more"


def test_library_builds_the_blob_channel_as_the_source_rebuilds_it() -> None:
    # ``source.py`` swaps the decoder of the photo trait's channel for one that
    # joins a large answer; these are the private parts it touches for that.
    blob = v1_channel.BlobRpcChannel.__init__
    assert list(inspect.signature(blob).parameters) == [
        "self",
        "rpc_channel",
        "raw_blob_rpc_channel",
        "security_data",
    ]
    _sets(blob, "_rpc_channel", "_raw_blob_rpc_channel", "_security_data")
    rpc = v1_channel.RpcChannel.__init__
    assert list(inspect.signature(rpc).parameters) == [
        "self",
        "rpc_strategies_cb",
        "logger",
    ]
    _sets(rpc, "_rpc_strategies_cb", "_logger")
    assert "decoder" in {field.name for field in fields(v1_channel.RpcStrategy)}
    assert RoborockMessageProtocol.MAP_RESPONSE_PART == 300
    # The trait's channel is of that kind.
    channel = inspect.getsource(v1_channel.V1Channel.blob_rpc_channel.fget)
    assert "BlobRpcChannel(" in channel


def test_library_hands_out_the_pushes_as_the_source_listens_to_them() -> None:
    # ``source.py`` hears of a save of the map through this private attribute.
    assert "add_dps_listener" in inspect.signature(PropertiesApi.__init__).parameters
    _sets(PropertiesApi.__init__, "_add_dps_listener")
    # It is the channel's own method: a listener gets a dict of the values of one
    # push, and the call gives back what removes it.
    manager = inspect.getsource(importlib.import_module(DEVICE_MANAGER))
    assert "channel.add_dps_listener," in manager
    add = inspect.getsource(v1_channel.V1Channel.add_dps_listener)
    assert "return self._dps_listeners.add_callback(listener)" in add
    handler = inspect.getsource(v1_channel.V1Channel._on_mqtt_message)
    assert "self._dps_listeners(datapoints)" in handler
    message = RoborockMessage(
        protocol=RoborockMessageProtocol.GENERAL_RESPONSE,
        payload=json.dumps({"dps": {"128": 4}, "t": 1}).encode(),
    )
    assert decode_data_protocol_message(message) == {
        RoborockDataProtocol.ADDITIONAL_PROPS: 4
    }


def test_library_still_words_a_timeout_as_the_source_expects() -> None:
    # The library has no exception of its own for it on this path.
    source = inspect.getsource(v1_channel)
    assert 'RoborockException(f"Command timed out after' in source


def test_library_ends_every_v1_request_after_its_timeout() -> None:
    # A live read waits for a photo in flight without a limit of its own: the
    # channel the photo goes over ends each request.
    send = inspect.getsource(v1_channel.RpcChannel._send_rpc)
    assert "asyncio.wait_for(future, timeout=_TIMEOUT)" in send
    assert v1_channel._TIMEOUT == 10.0
    # A command that must go out once is given up before the library's next
    # connection gets it.
    assert SEND_ONCE_SECONDS < v1_channel._TIMEOUT


def test_library_offers_the_map_trait_as_the_past_map_read_uses_it() -> None:
    # ``record_map`` sends ``get_clean_record_map`` over the map trait's channel
    # and parses the answer with the trait's converter, as the trait's refresh.
    assert RoborockCommand.GET_CLEAN_RECORD_MAP == "get_clean_record_map"
    assert "map_content" in PropertiesApi.__annotations__
    # The library's decorator makes the class a factory, so look at an instance.
    trait = MapContentTrait()
    assert isinstance(type(trait).rpc_channel, property)
    converter = trait.converter
    assert inspect.iscoroutinefunction(converter.async_parse_map_content)
    assert list(inspect.signature(converter.async_parse_map_content).parameters) == [
        "response"
    ]
    # ``supports_past_maps`` rests on this: a trait not set up has no channel.
    # A trait the library has built but not yet wired has no ``_rpc_channel`` at all
    # (its constructor does not set one); an unset one is ``None``.
    with pytest.raises(AttributeError):
        _ = MapContentTrait().rpc_channel
    unset = MapContentTrait()
    unset._rpc_channel = None
    with pytest.raises(ValueError, match="invalid state"):
        _ = unset.rpc_channel
    names = {field.name for field in fields(MapContent)}
    assert {"image_content", "map_data"} <= names


def test_library_keeps_the_map_response_object_while_the_bytes_stay() -> None:
    # A pause of photo and map requests ends early on a new core map, which the
    # collector sees as another ``raw_api_response`` object (compared by
    # identity, nothing copied). The trait's refresh returns early on equal
    # bytes, and the merge replaces a value only when it differs.
    assert "raw_api_response" in {field.name for field in fields(MapContent)}
    refresh = inspect.getsource(type(MapContentTrait()).refresh)
    assert re.search(r"self\.raw_api_response == response:\s*return", refresh)
    first = b"map bytes"
    trait = MapContent(raw_api_response=first)
    merge_trait_values(trait, MapContent(raw_api_response=bytes(bytearray(first))))
    assert trait.raw_api_response is first
    other = b"another map"
    merge_trait_values(trait, MapContent(raw_api_response=other))
    assert trait.raw_api_response is other


def _robot_response(answer: dict[str, object]) -> RoborockMessage:
    """A V1 response of the robot to request 7, as the library decodes it."""
    point = json.dumps({"id": 7, **answer})
    payload = json.dumps({"dps": {str(RoborockMessageProtocol.RPC_RESPONSE): point}})
    return RoborockMessage(
        protocol=RoborockMessageProtocol.RPC_RESPONSE, payload=payload.encode()
    )


@pytest.mark.parametrize(
    ("answer", "kind", "first"),
    [
        ({"result": "unknown_method"}, RoborockUnsupportedFeature, str),
        ({"error": {"code": -10000, "message": "x"}}, RoborockException, dict),
        ({"error": {"code": -10007, "message": "x"}}, RoborockInvalidStatus, dict),
        ({"result": "retry"}, RoborockException, str),
        ({"error": None}, RoborockException, str),
        ({"error": "a made-up text"}, RoborockException, str),
        # A robot's text that begins like one of the library's own: an answer.
        ({"error": "Failed to get photo"}, RoborockException, str),
    ],
)
def test_library_raises_the_robot_s_error_answers_as_the_source_tells_them(
    answer: dict[str, object], kind: type[RoborockException], first: type
) -> None:
    # ``robot_answered`` tells the robot's error answers from failures of the
    # library or the connection by these types and texts; ``unknown_method``
    # stops the maps of a vacuum (``PastMapsRefused``).
    error = decode_rpc_response(_robot_response(answer)).api_error
    assert type(error) is kind
    assert isinstance(error.args[0], first)
    assert robot_answered(error)
    # The library's own failures are texts of their own (``_FAILURE_TEXTS``).
    library = inspect.getsource(v1_channel) + inspect.getsource(mqtt_channel)
    library += inspect.getsource(local_channel) + inspect.getsource(roborock_session)
    for text in source_module._FAILURE_TEXTS:
        assert f'("{text}' in library or f'(f"{text}' in library, text
    assert not robot_answered(
        RoborockException("No available connection to send command")
    )


def test_library_offers_an_mqtt_channel_of_its_own_for_two_writes() -> None:
    # The order and the settings of the rooms go over the channel of core's map list,
    # the library's MQTT-only one: with one strategy it sends nothing twice.
    assert "maps" in PropertiesApi.__annotations__
    trait = MapsTrait(SimpleNamespace())
    assert isinstance(type(trait).rpc_channel, property)
    assert type(trait).mqtt_rpc_channel is True
    choose = inspect.getsource(PropertiesApi._get_rpc_channel)
    assert re.search(
        r'hasattr\(trait, "mqtt_rpc_channel"\):\s*return self._mqtt_rpc_channel', choose
    )
    channel = inspect.getsource(v1_channel.V1Channel.mqtt_rpc_channel.fget)
    assert "RpcChannel(lambda: [self._create_mqtt_rpc_strategy()]" in channel
    # Not set up it has no channel, which is one of these errors.
    with pytest.raises((AttributeError, ValueError)):
        _ = trait.rpc_channel
    # Subscribed before it publishes, so a failure to subscribe sent nothing.
    send = inspect.getsource(v1_channel.RpcChannel._send_rpc)
    assert send.index("channel.subscribe(") < send.index("channel.publish(")


def test_library_words_what_surely_was_not_sent_as_the_source_expects() -> None:
    library = "".join(
        inspect.getsource(module)
        for module in (v1_channel, mqtt_channel, roborock_session)
    )
    for text in source_module._NOT_SENT_TEXTS:
        # That of a publish has the channel's words, then those of the session.
        for part in re.split(r"(?<=MQTT message: )", text):
            assert part in library, text


async def test_library_composes_the_texts_of_a_failed_publish() -> None:
    # The whole text as the library raises it, not only its parts.
    session = SimpleNamespace(_client=None, _client_lock=asyncio.Lock())

    async def publish(topic: str, message: bytes, qos: Any) -> None:
        await roborock_session.RoborockMqttSession.publish(session, topic, message, qos)

    channel = SimpleNamespace(
        _encoder=lambda message: b"",
        _logger=Mock(),
        _mqtt_session=SimpleNamespace(publish=publish),
        _publish_topic="topic",
    )
    with pytest.raises(RoborockException) as not_connected:
        await mqtt_channel.MqttChannel.publish(channel, Mock())
    channel._encoder = Mock(side_effect=ValueError("broken"))
    with pytest.raises(RoborockException) as not_encoded:
        await mqtt_channel.MqttChannel.publish(channel, Mock())

    assert source_module._surely_not_sent(not_connected.value)
    assert source_module._surely_not_sent(not_encoded.value)


def test_library_restarts_a_sick_mqtt_session_as_the_pause_expects() -> None:
    # The third timeout in a row may let the library restart its MQTT session,
    # at most once in 30 minutes; the pause starts after three for that.
    assert health_manager.TIMEOUT_THRESHOLD == 3 == PAUSE_AFTER_TIMEOUTS
    assert timedelta(minutes=30) == health_manager.RESTART_COOLDOWN


@pytest.mark.parametrize(
    ("response", "expected"),
    [
        # A robot that has never cleaned, in both answers the library reads.
        ([0, 0, 0, []], True),
        ({"clean_time": 0, "clean_area": 0, "clean_count": 0, "records": []}, True),
        # Cleaning time or a count without a listed clean (history deleted).
        ([1200, 5_000_000, 0, []], False),
        ([0, 0, 2, []], False),
        # An answer without the list.
        ({"clean_time": 0, "clean_count": 0}, False),
    ],
)
def test_library_summary_says_no_cleans_only_once_read(
    response: object, expected: bool
) -> None:
    # The empty backlog rests on these: core's trait starts with no fields set,
    # and a read fills them in as the library converts the robot's answer.
    trait = CleanSummaryTrait()
    source = RawCommandSource(SimpleNamespace(clean_summary=trait))
    assert source.lists_no_cleans() is False
    merge_trait_values(trait, CleanSummaryConverter().convert(response))
    assert source.lists_no_cleans() is expected


def test_core_updates_a_cleaning_vacuum_every_15_or_30_seconds() -> None:
    # The live timeline is read at core's updates, at least 15 s apart
    # (LIVE_INTERVAL_SECONDS: each one on a local link and on a cloud link) and
    # at a new state: the docs and the quality scale say so.
    assert timedelta(seconds=15) == core_const.V1_LOCAL_IN_CLEANING_INTERVAL
    assert timedelta(seconds=30) == core_const.V1_CLOUD_IN_CLEANING_INTERVAL


@pytest.mark.parametrize(
    "decoder",
    [
        create_blob_response_decoder(),
        create_map_response_decoder(
            SecurityData(endpoint="made-up-endpoint", nonce=b"0" * 16)
        ),
    ],
)
def test_library_photo_and_map_channels_drop_the_robot_s_error_answers(
    decoder: Callable[[RoborockMessage], object],
) -> None:
    # The photo (blob) and past map channels decode only frames of a picture or
    # a map, so an error answer of the robot (``unknown_method`` too) is not
    # delivered there: the request ends as a timeout. ``PhotoRefused`` for the
    # photo's own answer and ``PastMapsRefused`` / ``PastMapUnavailable("error
    # answer")`` stay for a library that delivers them; until then a robot
    # without past maps is found by the timeouts and the signs that MQTT works.
    message = _robot_response({"result": "unknown_method"})
    try:
        decoded = decoder(message)
    except RoborockException:
        decoded = None  # refused, logged by the library and dropped
    assert decoded is None


def test_library_status_has_the_camera_status_the_capture_is_read_from() -> None:
    # Core's status trait is a StatusV2 that every poll refreshes; the capture
    # check reads its camera_status (bit 10) without a request.
    by_name = {field.name: field for field in fields(StatusV2)}
    assert "camera_status" in by_name, "the status lost camera_status"
    assert "int" in str(by_name["camera_status"].type)
    assert StatusV2().camera_status is None


def test_library_status_says_why_the_robot_goes_to_the_dock() -> None:
    # ``back_type`` of core's status: 1 to wash the mop, 4 to empty the bin, 5 to
    # charge. The robot pushes it as dps 139, which the library does not merge, so
    # it comes with core's polls.
    by_name = {field.name: field for field in fields(StatusV2)}
    assert "int" in str(by_name["back_type"].type)
    assert StatusV2().back_type is None


def test_library_status_says_which_work_of_its_own_the_dock_does() -> None:
    # ``wash_status`` of core's status, read with its state: the kind of the job in
    # the high byte. The library merges no push of it, so it comes with core's
    # polls only: the manager's rule of what it still names rests on that.
    by_name = {field.name: field for field in fields(StatusV2)}
    assert "int" in str(by_name["wash_status"].type)
    assert StatusV2().wash_status is None
    assert "dps" not in by_name["wash_status"].metadata
    assert "dps" in by_name["state"].metadata
    assert sorted(WASHING_STATES) == [23, 25]
    status = StatusV2(state=RoborockStateCode.washing_the_mop_2, wash_status=1538)
    assert dock_work_codes(status) == (25, 1538)


def test_library_sends_a_control_over_the_public_command_trait() -> None:
    # ``async_send`` hands a control command to core's ``properties_api.command``
    # as it is: no trait state is changed, core's refresh reads it back.
    assert "command" in PropertiesApi.__annotations__
    send = CommandTrait.send
    assert inspect.iscoroutinefunction(send)
    assert list(inspect.signature(send).parameters) == ["self", "command", "params"]
    assert "self._rpc_channel.send_command(command, params=params)" in (
        inspect.getsource(send)
    )


def test_library_has_the_counters_of_the_parts_a_control_resets() -> None:
    # ``reset_part`` reads core's consumables trait and sends the counter's name.
    assert "consumables" in PropertiesApi.__annotations__
    names = {field.name for field in fields(ConsumableTrait)}
    assert set(PART_FIELDS.values()) <= names
    assert len(set(PART_FIELDS.values())) == 6
    counters = ConsumableTrait()
    assert [getattr(counters, name) for name in PART_FIELDS.values()] == [None] * 6
    # The names are those the library's own reset takes, sent as one-item lists.
    assert set(PART_FIELDS.values()) == {one.value for one in ConsumableAttribute}
    assert RoborockCommand.RESET_CONSUMABLE.value == RESET_COMMAND
    assert "RoborockCommand.RESET_CONSUMABLE, params=[consumable.value]" in (
        inspect.getsource(ConsumableTrait.reset_consumable)
    )


def test_library_reads_the_features_the_controls_depend_on() -> None:
    # ``features()`` reads these public fields of the robot's features; their
    # bits are the app's (C0 of the controls plan): the shake mop is bit 18 of
    # the robot's new features, the stored passes bit 30 of the last 8 hex
    # digits of the new feature string, and 114 and 118 are members of the
    # robot's feature list (the app's ``isSupportFeature``).
    by_name = {field.name: field for field in fields(DeviceFeatures)}
    assert by_name["is_shake_mop_set_supported"].metadata == {
        "robot_new_features": 1 << 18
    }
    assert by_name["is_clean_count_setting_supported"].metadata == {
        "new_feature_str_mask": (1 << 30, 8)
    }
    assert "list[int]" in str(by_name["feature_info"].type)
    assert (FEATURE_SEGMENT_CLEAN_OPTIONS, FEATURE_CLEAN_MOTOR_MODE) == (114, 118)
    # The exact custom mode (the app cleans rooms in custom mode with each
    # room's own settings, by another command) is bit 47 of the new feature
    # string, as the app reads it.
    assert by_name["is_exact_custom_mode_supported"].metadata == {
        "new_feature_str_bit": 47
    }
    features = DeviceFeatures.from_feature_flags(
        new_feature_info=1 << 18,
        # Bit 47: the 12th hex digit from the end is 8; bit 30 of the last 8.
        new_feature_info_str="800040000000",
        feature_info=[FEATURE_SEGMENT_CLEAN_OPTIONS, FEATURE_CLEAN_MOTOR_MODE],
        product_nickname=None,
    )
    source = RawCommandSource(SimpleNamespace(device_features=features))
    found = source.features()
    assert found.segment_clean_options is True
    assert found.clean_modes.is_shake_mop_set_supported is True
    assert found.clean_modes.is_clean_count_setting_supported is True
    assert found.clean_modes.is_set_clean_motor_mode_supported is True
    assert found.is_exact_custom_mode_supported is True
    without = DeviceFeatures.from_feature_flags(
        new_feature_info=0,
        new_feature_info_str="40000000",
        feature_info=[],
        product_nickname=None,
    )
    found = RawCommandSource(SimpleNamespace(device_features=without)).features()
    assert found.is_exact_custom_mode_supported is False


def test_library_knows_a_robot_that_keeps_an_order_of_the_rooms() -> None:
    # Member 123 of the robot's feature list, under the library's name, and the
    # two commands of the order, which go over the command channel as they are.
    by_name = {field.name: field for field in fields(DeviceFeatures)}
    assert by_name["is_order_clean_supported"].metadata == {"robot_features": 123}
    for listed, expected in (([123], True), ([114], False)):
        features = DeviceFeatures.from_feature_flags(
            new_feature_info=0,
            new_feature_info_str="",
            feature_info=listed,
            product_nickname=None,
        )
        source = RawCommandSource(SimpleNamespace(device_features=features))
        assert source.features().is_order_clean_supported is expected
    assert RoborockCommand.SET_CLEAN_SEQUENCE.value == ORDER_COMMAND
    assert RoborockCommand.GET_CLEAN_SEQUENCE.value == "get_clean_sequence"


def test_library_knows_what_the_settings_of_each_room_hold() -> None:
    # The passes of a room, and settings of more than 16 rooms: bits 51 and 77 of
    # the new feature string, under the library's names; and the command.
    for bit, name in (
        (51, "is_custom_clean_mode_count_supported"),
        (77, "is_max_zone_opened_supported"),
    ):
        for flags, expected in ((f"{1 << bit:024x}", True), ("0" * 24, False)):
            features = DeviceFeatures.from_feature_flags(
                new_feature_info=0,
                new_feature_info_str=flags,
                feature_info=[],
                product_nickname=None,
            )
            source = RawCommandSource(SimpleNamespace(device_features=features))
            assert getattr(source.features(), name) is expected
    assert RoborockCommand.GET_CUSTOMIZE_CLEAN_MODE.value == "get_customize_clean_mode"


def test_library_knows_a_robot_whose_schedules_are_read_one_by_one() -> None:
    # Member 122 of the robot's feature list and 4096 of its feature number, under the
    # library's names; the four reads go over the command channel as they are.
    by_name = {field.name: field for field in fields(DeviceFeatures)}
    summary, maps = (
        "is_support_fetch_timer_summary",
        "is_multi_map_segment_timer_supported",
    )
    assert by_name[summary].metadata == {"robot_features": 122}
    assert by_name[maps].metadata == {"robot_new_features": 4096}
    for listed, number, expected in (
        ([122], 0, (True, False)),
        ([114], 4096, (False, True)),
    ):
        features = DeviceFeatures.from_feature_flags(
            new_feature_info=number,
            new_feature_info_str="",
            feature_info=listed,
            product_nickname=None,
        )
        found = RawCommandSource(SimpleNamespace(device_features=features)).features()
        assert (getattr(found, summary), getattr(found, maps)) == expected
    assert RoborockCommand.APP_GET_INIT_STATUS.value == "app_get_init_status"
    assert RoborockCommand.GET_TIMEZONE.value == "get_timezone"
    assert RoborockCommand.GET_TIMER_SUMMARY.value == "get_timer_summary"
    assert RoborockCommand.GET_TIMER_DETAIL.value == "get_timer_detail"
    # Once the library's features keep where the schedules are, our read can go.
    assert "featureset" in {field.name for field in fields(AppInitStatusLocalInfo)}
    assert "featureset" not in by_name


def test_library_knows_a_robot_that_takes_the_actions_during_a_clean() -> None:
    # Two bits of the new feature string, under the library's names.
    for bit, name in (
        (0x02000000, "is_dynamically_skip_clean_zone_supported"),
        (0x04000000, "is_dynamically_add_clean_zones_supported"),
    ):
        for flags, expected in ((f"{bit:08x}", True), ("00000000", False)):
            features = DeviceFeatures.from_feature_flags(
                new_feature_info=0,
                new_feature_info_str=flags,
                feature_info=[],
                product_nickname=None,
            )
            source = RawCommandSource(SimpleNamespace(device_features=features))
            assert getattr(source.features(), name) is expected


def test_library_knows_which_jobs_of_its_own_the_dock_does() -> None:
    # Bit 27 of the new feature string; the dock's own feature, by its type.
    for dock, bits, drains, cleans in (
        (16, (27,), True, True),
        (16, (), False, True),
        # A dock whose tray is emptied by hand, and none.
        (10, (27,), True, False),
        (0, (), False, False),
    ):
        found = RawCommandSource(_dock_api(dock, bits=bits)).features()
        assert found.is_left_water_drain_supported is drains
        assert found.is_clean_carousel_self_clean_supported is cleans
    assert RoborockCommand.APP_AMETHYST_SELF_CHECK.value == "app_amethyst_self_check"


def test_library_has_what_the_notes_of_now_are_read_from() -> None:
    # The feature by its bit, and three numbers of the status, for which the library
    # has no names.
    by_name = {field.name: field for field in fields(DeviceFeatures)}
    assert by_name["is_unsave_map_reason_supported"].metadata == {"upper_32_bits": 14}
    for flags, expected in ((1 << (32 + 14), True), (0, False)):
        features = DeviceFeatures.from_feature_flags(
            new_feature_info=flags,
            new_feature_info_str="0" * 24,
            feature_info=[],
            product_nickname=None,
        )
        source = RawCommandSource(SimpleNamespace(device_features=features))
        assert source.reports_unsaved_map is expected
    status = StatusV2.from_dict(
        {"kct": 600, "unsave_map_reason": 1, "unsave_map_flag": 0}
    )
    assert [status.kct, status.unsave_map_reason, status.unsave_map_flag] == [600, 1, 0]
    # The hours of do not disturb come with every poll of core's.
    assert "self.properties_api.dnd," in inspect.getsource(coordinator_module)


def test_library_has_the_features_of_the_cleaning_settings() -> None:
    # ``features()`` reads each field of ``CleanModeFeatures`` by the library's
    # name: all but feature 118 (read from the feature list, above) are public
    # fields of the library's features, set when core sets the device up.
    library = {field.name for field in fields(DeviceFeatures)}
    ours = {field.name for field in fields(CleanModeFeatures)}
    assert ours - library == {"is_set_clean_motor_mode_supported"}
    # The model lists are read by the nickname of a short model name, and the
    # Saros 10R is one the library knows.
    assert product_nickname("roborock.vacuum.a144") is RoborockProductNickname.CORALPRO
    assert {
        m.name for m in CUSTOM_MODE_UNSUPPORTED_MODELS | SOFT_CLEAN_MODE_MODELS
    } <= {n.name for n in RoborockProductNickname}


def test_core_registers_the_product_model() -> None:
    # The model of ``ControlFeatures`` is the ``model`` of core's device info,
    # its product's model name.
    info = core_device_info("a")
    assert info.model == "roborock.vacuum.test"
    assert device_model(SimpleNamespace(device_info=info)) == "roborock.vacuum.test"
    assert device_model(SimpleNamespace(device_info=None)) is None
    assert device_model(SimpleNamespace()) is None


async def test_the_status_command_answers_with_the_cleaning_values() -> None:
    # Our own ``get_status`` goes over core's command channel; the library
    # sends it without parameters and gives back the decoded answer.
    assert RoborockCommand.GET_STATUS == "get_status"
    send = AsyncMock(
        return_value=[{"state": 8, "seq_type": 1, "fan_power": 104, "mop_mode": 300}]
    )
    source = RawCommandSource(SimpleNamespace(command=SimpleNamespace(send=send)))
    assert await source.clean_status() == CleanStatus(
        seq_type=1, fan_power=104, mop_mode=300, state=8
    )
    send.assert_awaited_once_with(RoborockCommand.GET_STATUS)


async def test_an_unanswered_status_read_is_a_robot_timeout() -> None:
    # Not a photo's: it counts towards no pause of the photos and maps.
    send = AsyncMock(side_effect=RoborockException("Command timed out after 10.0s"))
    source = RawCommandSource(SimpleNamespace(command=SimpleNamespace(send=send)))
    with pytest.raises(RobotTimeout) as caught:
        await source.clean_status()
    assert type(caught.value) is RobotTimeout
    assert str(caught.value) == "a status request timed out"


@pytest.mark.parametrize("codes", [RoborockErrorCode, RoborockDockErrorCode])
def test_an_error_code_the_library_lacks_is_the_member_unknown(codes) -> None:
    """``unknown_errors`` of the live push tells it from an error not reported."""
    assert codes(9999) is codes.unknown


def test_library_keeps_the_dock_features_the_tray_is_read_from() -> None:
    """``dock_has_tray`` reads ``device_features.dock_features`` on a real trait.

    A wrong path or name would read as no tray, so both are pinned.
    """
    assert isinstance(
        RoborockDockFeatures.is_clean_carousel_self_clean_supported, property
    )
    assert isinstance(RoborockDockFeatures.is_no_water_flow_carousel, property)
    # The library sets the dock's features on the instance once it knows the dock.
    trait = DeviceFeaturesTrait(SimpleNamespace(), SimpleNamespace())
    assert trait.dock_features.dock_type is RoborockDockTypeCode.o0_dock
    for dock, tray in (
        (RoborockDockTypeCode(16), True),
        (RoborockDockTypeCode(42), True),
        (RoborockDockTypeCode(10), False),
    ):
        trait.dock_features = RoborockDockFeatures.from_dock_type(dock)
        assert (
            RawCommandSource(SimpleNamespace(device_features=trait)).dock_has_tray
            is tray
        )


def _dock_api(
    dock_type: int, *, bits: tuple[int, ...] = (), status: StatusV2 | None = None
) -> SimpleNamespace:
    """Core's properties of a robot on a dock, built from the library's classes."""
    flags = DeviceFeatures.from_feature_flags(
        # Bit 25 (the dust settings) and bit 15 of the upper half (drying).
        new_feature_info=(1 << 25) | (1 << 47),
        new_feature_info_str=f"{sum(1 << bit for bit in bits):032x}",
        feature_info=[],
        product_nickname=RoborockProductNickname.CORALPRO,
    )
    trait = DeviceFeaturesTrait(SimpleNamespace(), SimpleNamespace())
    merge_trait_values(trait, flags)
    status = status or StatusV2()
    trait.dock_features = RoborockDockFeatures.from_dock_type(
        RoborockDockTypeCode(dock_type), has_am=status.has_am
    )
    return SimpleNamespace(
        device_features=trait,
        status=status,
        wash_towel_mode=WashTowelModeTrait(trait),
        smart_wash_params=SmartWashParams(),
        dust_collection_mode=DustCollectionModeTrait(),
    )


def test_library_has_what_the_settings_of_the_dock_depend_on() -> None:
    """``device_facts`` reads these on real objects: a wrong name reads as no."""
    # The app's features 41, 53, 83 and 112 are bits of the new feature string.
    api = _dock_api(
        16, bits=(41, 53, 83, 112), status=StatusV2(lab_status=1, dss=2 << 10)
    )
    facts = RawCommandSource(api, "roborock.vacuum.a144").device_facts()
    assert facts == DeviceFacts(
        model="roborock.vacuum.a144",
        dock_type=16,
        # Core reports none here.
        is_dock_known=False,
        is_washable=True,
        is_collectable=True,
        is_dryable=True,
        is_simple_wash_mode_supported=False,
        is_high_tmp_water_supported=False,
        is_steam_wash_supported=False,
        is_clean_fluid_auto_delivery_supported=True,
        is_hot_wash_towel_supported=True,
        is_auto_collection_2_supported=True,
        is_dry_interval_timer_supported=True,
        is_clean_fluid_delivery_supported=True,
        is_dust_collection_setting_supported=True,
        is_collect_dust_mode_supported=True,
        is_supported_drying=True,
        wash_towel_modes=(0, 1, 2),
        has_cleaning_fluid=True,
        saves_map=True,
        is_carpet_supported=False,
        is_carpet_custom_clean_supported=False,
        is_setting_carpet_first_supported=False,
        is_no_need_carpet_press_set_supported=False,
        is_carpet_deep_clean_supported=False,
        is_side_brush_lift_carpet_supported=False,
        is_carpet_shape_type_supported=False,
        is_detect_wire_carpet_supported=False,
        is_clean_direct_status_supported=False,
        is_auto_tear_down_mop_supported=False,
        is_right_brush_stretch_supported=False,
        is_corner_mop_stretch_supported=False,
        is_gap_deep_clean_supported=False,
        is_dirty_replenish_clean_supported=False,
        is_dirty_object_detect_supported=False,
        is_pet_supplies_deep_clean_supported=False,
        is_avoid_collision_mode_supported=False,
        is_two_gears_no_collision_supported=False,
        is_voice_control_supported=False,
        is_voice_control_led_supported=False,
        is_set_child_supported=False,
        is_led_status_switch_supported=False,
        is_flow_led_setting_supported=False,
        is_supported_valley_electricity=False,
        is_offline_map_supported=False,
        is_support_custom_dnd=False,
        has_dnd_list=False,
        is_ai_recognition_setting_supported=True,
        is_pet_snapshot_supported=False,
        product_features=frozenset(
            PRODUCT_FEATURE_MAP[RoborockProductNickname.CORALPRO]
        ),
        may_take_photos=True,
    )
    without = RawCommandSource(_dock_api(16)).device_facts()
    assert not without.is_hot_wash_towel_supported
    assert not without.is_auto_collection_2_supported
    assert not without.is_dry_interval_timer_supported
    assert not without.is_clean_fluid_delivery_supported
    assert not without.has_cleaning_fluid


CARPET_BITS = {
    "is_carpet_custom_clean_supported": 49,
    "is_no_need_carpet_press_set_supported": 57,
    "is_side_brush_lift_carpet_supported": 104,
    "is_detect_wire_carpet_supported": 105,
    "is_carpet_shape_type_supported": 119,
    # Masks of the low word: 8 and 0x800000.
    "is_carpet_deep_clean_supported": 3,
    "is_setting_carpet_first_supported": 23,
}


@pytest.mark.parametrize("name", CARPET_BITS)
def test_library_tells_what_the_carpet_settings_depend_on(name: str) -> None:
    api = _dock_api(16, bits=(CARPET_BITS[name],))
    facts = RawCommandSource(api).device_facts()
    assert {flag for flag in CARPET_BITS if getattr(facts, flag)} == {name}


FLOOR_BITS = {
    "is_clean_direct_status_supported": 70,
    "is_auto_tear_down_mop_supported": 80,
    "is_right_brush_stretch_supported": 54,
    "is_corner_mop_stretch_supported": 40,
    "is_gap_deep_clean_supported": 63,
    "is_dirty_replenish_clean_supported": 34,
    "is_dirty_object_detect_supported": 56,
    "is_pet_supplies_deep_clean_supported": 43,
    "is_avoid_collision_mode_supported": 36,
    "is_two_gears_no_collision_supported": 118,
}


@pytest.mark.parametrize("name", FLOOR_BITS)
def test_library_tells_what_the_floor_settings_depend_on(name: str) -> None:
    api = _dock_api(16, bits=(FLOOR_BITS[name],))
    facts = RawCommandSource(api).device_facts()
    assert {flag for flag in FLOOR_BITS if getattr(facts, flag)} == {name}


def test_library_tells_whether_the_robot_knows_carpets() -> None:
    for info, expected in ((512, True), (0xFFFFFFFF & ~512, False)):
        features = DeviceFeatures.from_feature_flags(
            new_feature_info=info,
            new_feature_info_str="",
            feature_info=[],
            product_nickname=None,
        )
        source = RawCommandSource(SimpleNamespace(device_features=features))
        assert source.device_facts().is_carpet_supported is expected


@pytest.mark.parametrize(
    ("name", "flags"),
    [
        ("is_voice_control_supported", {"new_feature_info_str": f"{1 << 37:032x}"}),
        ("is_voice_control_led_supported", {"new_feature_info_str": f"{1 << 58:032x}"}),
        ("is_offline_map_supported", {"new_feature_info_str": f"{1 << 14:032x}"}),
        ("is_support_custom_dnd", {"new_feature_info_str": f"{1 << 2:032x}"}),
        ("is_set_child_supported", {"new_feature_info": 1 << 8}),
        ("is_flow_led_setting_supported", {"new_feature_info": 1 << 24}),
        ("is_supported_valley_electricity", {"new_feature_info": 1 << 45}),
        ("is_led_status_switch_supported", {"feature_info": [119]}),
    ],
)
def test_library_tells_what_the_robot_s_own_settings_depend_on(
    name: str, flags: dict[str, Any]
) -> None:
    none: dict[str, Any] = {
        "new_feature_info": 0,
        "new_feature_info_str": "",
        "feature_info": [],
    }
    features = DeviceFeatures.from_feature_flags(
        **none | flags, product_nickname=RoborockProductNickname.CORALPRO
    )
    source = RawCommandSource(SimpleNamespace(device_features=features))
    facts = source.device_facts()
    others = {
        "is_voice_control_supported",
        "is_voice_control_led_supported",
        "is_offline_map_supported",
        "is_support_custom_dnd",
        "is_set_child_supported",
        "is_flow_led_setting_supported",
        "is_supported_valley_electricity",
        "is_led_status_switch_supported",
    }
    assert {flag for flag in others if getattr(facts, flag)} == {name}


def test_library_has_the_dock_kinds_the_settings_tell_apart() -> None:
    def facts(dock_type: int) -> DeviceFacts:
        return RawCommandSource(_dock_api(dock_type)).device_facts()

    assert facts(41).is_simple_wash_mode_supported
    assert facts(41).is_high_tmp_water_supported
    steam = [t for t in RoborockDockTypeCode if facts(t).is_steam_wash_supported]
    assert steam == [RoborockDockTypeCode.o7h_dock]
    assert (facts(1).is_collectable, facts(1).is_washable) == (True, False)
    assert (facts(3).is_washable, facts(3).is_dryable) == (True, False)
    # A dock the library does not know has nothing, and no type to go by.
    assert RoborockDockTypeCode(9999) is RoborockDockTypeCode.unknown
    unknown = facts(9999)
    assert unknown.dock_type is None
    has = (unknown.is_washable, unknown.is_collectable, unknown.is_dryable)
    assert has == (False, False, False)


@pytest.mark.parametrize(
    ("reported", "features", "known"),
    [
        (16, 16, True),
        (0, 0, True),
        # None reported: the library takes a plain charging dock.
        (None, None, False),
        (9999, 9999, False),
        # Reported only after the library made its features of the dock.
        (16, None, False),
    ],
)
def test_a_dock_is_known_when_core_reports_it(
    reported: int | None, features: int | None, known: bool
) -> None:
    def code(value: int | None) -> RoborockDockTypeCode | None:
        return None if value is None else RoborockDockTypeCode(value)

    api = _dock_api(0, status=StatusV2(dock_type=code(reported)))
    made = RoborockDockFeatures.from_dock_type(code(features))
    api.device_features.dock_features = made
    if features is None:
        assert made.dock_type is RoborockDockTypeCode.o0_dock
    assert RawCommandSource(api).device_facts().is_dock_known is known


def test_library_lists_the_water_amounts_of_a_model() -> None:
    api = _dock_api(16)
    api.device_features.is_dirty_replenish_clean_supported = True
    assert RawCommandSource(api).device_facts().wash_towel_modes == (0, 1, 2, 10)
    api = _dock_api(16)
    api.device_features.is_super_deep_wash_supported = True
    assert RawCommandSource(api).device_facts().wash_towel_modes == (0, 1, 2, 8)


def test_core_has_the_values_of_four_settings_of_the_dock() -> None:
    # Core's coordinator refreshes these traits; each value is the robot's code.
    source = inspect.getsource(coordinator_module)
    for name in ("smart_wash_params", "wash_towel_mode", "dust_collection_mode"):
        assert name in PropertiesApi.__annotations__
        assert f"self.properties_api.{name}" in source
    api = _dock_api(16, status=StatusV2.from_dict({"auto_dust_collection": 2}))
    assert RawCommandSource(api).core_device_values() == DeviceValues(dust_switch=2)
    api.smart_wash_params = SmartWashParams.from_dict(
        {"smart_wash": 1, "wash_interval": 1200}
    )
    api.wash_towel_mode.wash_mode = WashTowelModes.SMART
    api.dust_collection_mode.mode = RoborockDockDustCollectionModeCode(4)
    assert RawCommandSource(api).core_device_values() == DeviceValues(
        smart_wash=1, wash_interval=1200, wash_mode=10, dust_switch=2, dust_mode=4
    )
    # A code the library lacks is its own placeholder, never the robot's value.
    api.dust_collection_mode.mode = RoborockDockDustCollectionModeCode(77)
    assert RawCommandSource(api).core_device_values().dust_mode is None


def test_core_has_the_values_of_four_settings_of_the_robot() -> None:
    # Core's coordinator refreshes these traits with every poll.
    source = inspect.getsource(coordinator_module)
    names = ("sound_volume", "child_lock", "flow_led_status")
    for name in (*names, "valley_electricity_timer"):
        assert name in PropertiesApi.__annotations__
        assert f"self.properties_api.{name}" in source
    timer = {"start_hour": 22, "start_minute": 0, "end_hour": 7, "end_minute": 5}
    api = SimpleNamespace(
        sound_volume=SoundVolume(volume=33),
        child_lock=ChildLockStatus.from_dict({"lock_status": 1}),
        flow_led_status=FlowLedStatus.from_dict({"status": 0}),
        valley_electricity_timer=ValleyElectricityTimer.from_dict(
            timer | {"enabled": 1}
        ),
        # Core never reads it, so its value is the library's default.
        led_status=LedStatus(),
    )
    assert "self.properties_api.led_status" not in source
    assert RawCommandSource(api).core_device_values() == DeviceValues(
        volume=33,
        child_lock=1,
        status_light=0,
        off_peak=1,
        off_peak_time="22:00-07:05",
    )


@pytest.mark.parametrize(
    ("text", "several"),
    [
        # Bit 0 of the 36th character from the end, alone and among others.
        ("1" + "0" * 35, True),
        ("00" + "F" + "0" * 35, True),
        ("e" + "f" * 35, False),
        ("10" + "0" * 35, False),
        ("f" * 35, False),
        ("", False),
        ("g" + "0" * 35, False),
        # An odd text with the bit counts as one with several: the rows are not shown.
        ("0x1" + "0" * 35, True),
    ],
)
def test_library_tells_of_several_quiet_periods(text: str, several: bool) -> None:
    features = DeviceFeatures.from_feature_flags(
        new_feature_info=0,
        new_feature_info_str=text,
        feature_info=[],
        product_nickname=None,
    )
    source = RawCommandSource(SimpleNamespace(device_features=features))
    assert source.device_facts().has_dnd_list is several


def test_the_account_tells_of_several_quiet_periods_too() -> None:
    # Public all the way: core's coordinator, the library's device, its account data.
    # It is fresh at each start, while core keeps the library's features: once those
    # follow a firmware update, this can go.
    assert isinstance(RoborockDataUpdateCoordinator.device, property)
    assert isinstance(RoborockDevice.device_info, property)
    assert "new_feature_set" in {field.name for field in fields(HomeDataDevice)}
    assert NewFeatureStrBit.SUPPORT_MULTIPLE_DND_TIME_PERIODS == 140
    refresh = inspect.getsource(DeviceFeaturesTrait.refresh)
    assert "_device_cache" in refresh


def test_core_keeps_what_do_not_disturb_suppresses() -> None:
    """Our own read stays: a write is built from an answer of that very control."""
    assert "actions" in {field.name for field in fields(DnDTimer)}


def test_core_has_how_the_robot_avoids_collisions_from_its_polls_only() -> None:
    api = _dock_api(16, status=StatusV2.from_dict({"collision_avoid_status": 0}))
    assert RawCommandSource(api).core_device_values() == DeviceValues(collision=0)
    # No push of the robot carries it, nor the camera status: core learns of a change
    # by its next read of the status.
    pushed = {f.name for f in fields(StatusV2) if "dps" in f.metadata}
    assert "state" in pushed
    assert not pushed & {"collision_avoid_status", "camera_status"}


def test_library_names_the_commands_of_the_vacuum_s_settings() -> None:
    commands = {name: sent for name, (sent, _, _) in DEVICE_READS.items()}
    reads = {name: getattr(sent, "value", sent) for name, sent in commands.items()}
    assert reads == {
        "wash_water_temperature": "get_wash_water_temperature",
        "cleaning_fluid": "get_auto_delivery_cleaning_fluid",
        "dryer": "app_get_dryer_setting",
        "robot_location": "app_get_init_status",
        "carpet_clean_mode": "get_carpet_clean_mode",
        "switch_status": "get_prop",
        "carpet_boost": "get_carpet_mode",
        "carpet_deep_clean": "app_get_carpet_deep_clean_status",
        "carpet_side_brush": "app_get_robot_setting",
        "carpet_wires": "app_get_robot_setting",
        "clean_direction": "app_get_robot_setting",
        "remove_mop": "app_get_robot_setting",
        "side_brush_reach": "get_right_brush_stretch_status",
        "mop_reach": "get_stretch_tag_status",
        "gap_clean": "get_gap_deep_clean_status",
        "heavy_dirt": "get_dirty_object_detect_status",
        "pet_things": "get_pet_supplies_deep_clean_status",
        "voice_assistant": "get_voice_service_switch",
        "assistant_light": "get_ap_mic_led_status",
        "button_light": "get_led_status",
        "offline_map": "get_offline_map_status",
        "dnd": "get_dnd_timer",
    }
    # What the changes of the carpets send, and the one name the library lacks.
    known = {command.value for command in RoborockCommand}
    carpets = {
        name
        for row in DEVICE_SETTINGS
        if row.group == "carpet"
        for name in row.commands
    }
    assert carpets - known == {"app_set_priority_carpet_cleaning_status"}
    assert carpets & known == {
        "app_set_carpet_deep_clean_status",
        "app_set_cross_carpet_cleaning_status",
        "app_set_robot_setting",
        "set_carpet_clean_mode",
        "set_carpet_mode",
    }
    # Of the floors it has all.
    floors = {
        name for row in DEVICE_SETTINGS if row.group == "floor" for name in row.commands
    }
    assert floors <= known
    assert len(floors) == 8
    # Of the robot's own it lacks the voice assistant; once it has it, use its names.
    robot = {
        name for row in DEVICE_SETTINGS if row.group == "robot" for name in row.commands
    }
    assert robot - known == {"set_voice_service_switch"}
    assert len(robot & known) == 11
    assert set(reads.values()) - known == {"get_voice_service_switch"}


def test_library_has_what_the_options_of_the_camera_depend_on() -> None:
    assert RoborockCommand.GET_CAMERA_STATUS.value == "get_camera_status"
    assert RoborockCommand.SET_CAMERA_STATUS.value == "set_camera_status"
    # Whether somebody else shared the vacuum: the account's word for it.
    share = {field.name: field for field in fields(HomeDataDevice)}["share"]
    assert share.default is None
    api = _dock_api(16, bits=(50,), status=StatusV2(camera_status=28071))
    facts = RawCommandSource(api, "roborock.vacuum.a144").device_facts()
    assert facts.is_pet_snapshot_supported
    assert facts.is_ai_recognition_setting_supported
    assert (facts.camera, facts.recognizes_obstacles) == (28071, True)
    assert {"camera_rgb", "airecognition_pet", "realtimevideo"} <= (
        facts.product_features
    )


def test_the_products_whose_app_does_not_ask_for_the_camera_word() -> None:
    """Their options are shown and never written; a new one is looked at first."""
    only_shown = {
        product.name
        for product, features in PRODUCT_FEATURE_MAP.items()
        if ProductFeatures.AIRECOGNITION_SETTING in features
        and not {ProductFeatures.REALTIMEVIDEO, ProductFeatures.CAMERA_DUALLINE}
        & set(features)
    }
    assert only_shown == {
        "PEARL",
        "PEARLS",
        "PEARLC",
        "PEARLSLITE",
        "PEARLE",
        "PEARLELITE",
        "VIVIANC",
        "ULTRONLITE",
        "TOPAZSC",
        # New with python-roborock 7.41.0, compared with the app plugin.
        "BERYLCE",
        "PEARLCLITE",
        "PEARLEH",
        "QUINN",
        "QUINNE",
        "QUINNS",
        "VIVIANSPROE",
    }


def test_every_product_with_a_photo_camera_is_sorted_by_its_consent() -> None:
    """One that the library learns fails here: compare it with the app plugin first."""
    cameras = {
        product.name
        for product, features in PRODUCT_FEATURE_MAP.items()
        if {ProductFeatures.REALTIMEVIDEO, ProductFeatures.CAMERA_DUALLINE}
        & set(features)
    }
    another_consent = {"VERDELITES", "VIDA", "BERYLC", "BERYLS"}
    never_compared = {
        "BERYL",
        "BERYLE",
        "CORALPROS",
        "CRAG",
        "HERA",
        "PANDORA",
        "PEARLFPRO",
        "VIDAS",
        "VIVIANF",
    }
    allowed = {product.name for product in PHOTO_CONSENT_PRODUCTS}
    only_in_the_app = another_consent | never_compared
    assert not allowed & only_in_the_app
    assert cameras == allowed | only_in_the_app


def test_core_s_status_tells_what_holds_a_setting_back() -> None:
    names = {field.name for field in fields(StatusV2)}
    assert {
        "state",
        "in_cleaning",
        "in_fresh_state",
        "lab_status",
        "camera_status",
    } <= names
    status = StatusV2.from_dict({"state": 8, "in_cleaning": 0, "in_fresh_state": 0})
    assert tells_task(status)
    status.in_fresh_state = 1
    assert not tells_task(status)
    status.in_cleaning = RoborockInCleaning(3)
    assert tells_task(status)


def test_library_lacks_what_our_reads_of_the_carpets_are_for() -> None:
    # The location is parsed with the init status and dropped; the switches are not
    # in the status. Once the library keeps them, the reads of our own can go.
    assert "location" in {field.name for field in fields(AppInitStatusLocalInfo)}
    assert "location" not in {field.name for field in fields(DeviceFeatures)}
    assert "switch_status" not in {field.name for field in fields(StatusV2)}


def test_library_sends_empty_parameters_as_an_empty_list() -> None:
    # So the ``{}`` of a read goes out as ``[]``, as no parameters do.
    for params in (None, [], {}):
        request = RequestMessage(RoborockCommand.GET_CARPET_MODE, params)
        message = request.encode_message(RoborockMessageProtocol.RPC_REQUEST)
        assert message.payload is not None
        sent = json.loads(json.loads(message.payload)["dps"]["101"])
        assert sent["params"] == []


def test_library_still_lets_a_reply_end_a_blob_request() -> None:
    # ``patrol_photos`` passes the robot's ordinary reply on to the request that waits
    # for a picture, wraps the strategy's encoder to know the request, and leaves out
    # the count of timeouts that may restart the account's connection.
    names = {field.name for field in fields(v1_channel.RpcStrategy)}
    assert {"encoder", "decoder", "health_manager"} <= names
    send = inspect.getsource(v1_channel.RpcChannel._send_rpc)
    assert "message = strategy.encoder(request)" in send
    assert "future.set_exception(decoded.api_error)" in send
    # All that it logs goes to the logger the channel was given.
    channel = inspect.getsource(v1_channel.RpcChannel)
    assert "_LOGGER" not in channel
    assert RoborockMessageProtocol.RPC_RESPONSE == 102
    assert "get_patrol_photo" not in set(RoborockCommand)
    assert "is_video_patrol_supported" in DeviceFeatures.__annotations__


def test_core_offers_a_wet_dry_vacuum_as_the_source_reads_it() -> None:
    assert isinstance(RoborockCoordinators.a01, property)
    coordinator = RoborockWetDryVacUpdateCoordinator
    assert hasattr(coordinator, "duid")
    assert isinstance(coordinator.device, property)
    _sets(coordinator.__init__, "api")
    assert isinstance(RoborockDevice.product, property)
    # Listening with ``async_add_listener`` would make core poll: core's own listener
    # is on the api, and so is what the snapshot reads.
    assert isinstance(A01Api.values, property)
    assert isinstance(A01Api.last_message_time, property)


def test_library_lets_the_source_listen_to_a_wet_dry_vacuum() -> None:
    _sets(A01Api.__init__, "_channel")
    assert "__init__" not in vars(DyadApi)
    channel = mqtt_channel.MqttChannel
    assert list(inspect.signature(channel.subscribe).parameters) == ["self", "callback"]
    assert list(inspect.signature(channel.publish).parameters)[:2] == [
        "self",
        "message",
    ]
    assert isinstance(channel.is_connected, property)
    # A message goes out without a count that may restart the account's connection:
    # only what waits for an answer keeps it.
    assert "health_manager" not in inspect.getsource(channel.publish)
    # The notice whether the vacuum is connected.
    assert RoborockMessageProtocol.DEVICE_ONLINE == 500


def test_library_gives_the_schedule_of_a_wet_dry_vacuum_as_a_list() -> None:
    assert RoborockDyadDataProtocol.SCHEDULE_TASK == WET_DRY_SCHEDULE_DP == 10002
    task = {"id": 1, "on": True, "cron": "5 14 * * 1", "dpAction": {"200": 1}}
    damaged = '[{"id": 1, "on"'
    for told, decoded in ((json.dumps([task]), [task]), ("", ""), (damaged, damaged)):
        message = encode_mqtt_payload({RoborockDyadDataProtocol.SCHEDULE_TASK: told})
        assert decode_a01_response(message) == {WET_DRY_SCHEDULE_DP: decoded}


def test_library_still_asks_a_wet_dry_vacuum_as_the_source_does() -> None:
    query = inspect.getsource(DyadApi.query_values)
    assert "{RoborockDyadDataProtocol.ID_QUERY: protocols}" in query
    assert "value_encoder=json.dumps" in query
    assert RoborockDyadDataProtocol.ID_QUERY == 10000


async def test_the_source_writes_to_a_wet_dry_vacuum_as_the_library_does(
    freezer: FrozenDateTimeFactory,
) -> None:
    # The time is in the message.
    freezer.move_to("2026-12-30T12:00:00+00:00")
    assert "send_decoded_command(self._channel, params)" in inspect.getsource(
        DyadApi.set_value
    )
    channel = FakeChannel()
    source = WetDrySource(
        SimpleNamespace(
            duid="made-up-device-ABCD",
            device=SimpleNamespace(product=SimpleNamespace(model="made-up")),
            api=DyadApi(channel),
        )
    )
    # All of them: the library must know each by the same number.
    sends = dict.fromkeys(sorted(WRITABLE), 1)
    assert await source.async_send(sends) is True
    await send_decoded_command(
        channel,  # type: ignore[arg-type]  # the library's own fake
        {RoborockDyadDataProtocol(dp): value for dp, value in sends.items()},
    )
    ours, theirs = channel.published_messages
    assert ours.payload == theirs.payload
    assert (ours.version, ours.protocol) == (theirs.version, theirs.protocol)
    assert channel.publish.await_args_list[0].kwargs == {}
    # We give no quality of service: the library gives the default.
    default = inspect.signature(mqtt_channel.MqttChannel.publish).parameters["qos"]
    assert channel.publish.await_args_list[1].kwargs == {"qos": default.default}


async def test_a_cancelled_publish_leaves_nothing_in_the_library_s_session() -> None:
    # A command is cancelled when the vacuum does something else before it went out.
    session = RoborockMqttSession(
        MqttParams(host="", port=0, tls=False, username="", password="")
    )
    client = Mock(publish=AsyncMock())
    session._client = client
    async with session._client_lock:
        publishing = asyncio.create_task(session.publish("made-up", b"cancelled"))
        await asyncio.sleep(0)
        publishing.cancel()
        with pytest.raises(asyncio.CancelledError):
            await publishing
    await session.publish("made-up", b"next")
    assert [call.args[1] for call in client.publish.await_args_list] == [b"next"]


def test_library_turns_the_use_of_a_part_into_seconds_left() -> None:
    # The snapshot turns it back.
    for dp in (WetDryDp.MESH_LEFT, WetDryDp.BRUSH_LEFT):
        left = convert_dyad_value(RoborockDyadDataProtocol(dp), 143)
        assert left == (PART_LIFE_MINUTES - 143) * 60
    assert convert_dyad_value(RoborockDyadDataProtocol.POWER, 75) == 75
