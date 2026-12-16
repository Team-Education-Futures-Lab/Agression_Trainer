"""
Tests for SessionStore — registry and per-clip reset of session state.
"""

import os
import sys
from unittest.mock import MagicMock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../src"))

from segmenter import UtteranceSegmenter
from session_store import SessionStore
from streaming_vad import EnergyVad


def open_session(store: SessionStore, sid: str = "s1", ws=None):
    return store.open(sid, ws or MagicMock(), "nl", EnergyVad(), UtteranceSegmenter())


class TestOpen:
    def test_open_registers_session(self):
        store = SessionStore()
        open_session(store)
        assert "s1" in store

    def test_open_keeps_websocket_and_language(self):
        store = SessionStore()
        ws = MagicMock()
        entry = open_session(store, ws=ws)
        assert entry.websocket is ws
        assert entry.language == "nl"

    def test_open_initialises_counters(self):
        entry = open_session(SessionStore())
        assert entry.window_seq == 0
        assert entry.last_committed_id == 0
        assert entry.final_chain is None
        assert entry.partial_task is None

    def test_open_replaces_stale_entry(self):
        store = SessionStore()
        first  = open_session(store)
        second = open_session(store)
        assert store.get("s1") is second
        assert second is not first


class TestCloseAndGet:
    def test_close_removes_session(self):
        store = SessionStore()
        open_session(store)
        store.close("s1")
        assert "s1" not in store
        assert store.get("s1") is None

    def test_close_unknown_session_does_not_raise(self):
        SessionStore().close("nope")

    def test_sessions_are_isolated(self):
        store = SessionStore()
        a = open_session(store, "a")
        b = open_session(store, "b")
        assert store.get("a") is a and store.get("b") is b


class TestReset:
    def test_reset_resets_counters_and_bumps_generation(self):
        store = SessionStore()
        entry = open_session(store)
        entry.window_seq     = 5
        entry.partial_mark_s = 2.0
        store.reset("s1")
        assert entry.window_seq == 0
        assert entry.partial_mark_s == 0.0
        assert entry.generation == 1

    def test_reset_restarts_segmenter_clock(self):
        store = SessionStore()
        entry = open_session(store)
        entry.segmenter.push(b"\x00" * 1024, 0.0)
        assert entry.segmenter.now > 0
        store.reset("s1")
        assert entry.segmenter.now == 0.0

    def test_reset_keeps_session_and_websocket(self):
        store = SessionStore()
        ws = MagicMock()
        entry = open_session(store, ws=ws)
        store.reset("s1")
        assert store.get("s1") is entry
        assert entry.websocket is ws

    def test_reset_unknown_session_does_not_raise(self):
        SessionStore().reset("nope")


class TestNextSeq:
    def test_increments_from_one(self):
        store = SessionStore()
        open_session(store)
        assert [store.next_seq("s1") for _ in range(3)] == [1, 2, 3]

    def test_unknown_session_returns_zero(self):
        assert SessionStore().next_seq("nope") == 0

    def test_restarts_after_reset(self):
        store = SessionStore()
        open_session(store)
        store.next_seq("s1")
        store.reset("s1")
        assert store.next_seq("s1") == 1
