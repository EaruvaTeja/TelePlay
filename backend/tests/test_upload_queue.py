"""U3.x upload order: a forwarded burst is saved one by one, in the order Telegram sent it.

The queue is driven with short real settle times, so the tests run in well under a second.
"""
import asyncio
from types import SimpleNamespace

from app import upload_queue
from app.upload_queue import UploadQueue

SETTLE = 0.05


def _run(coro):
    return asyncio.run(coro)


def test_burst_sent_out_of_order_is_processed_in_message_order():
    async def scenario():
        done: list[int] = []

        async def process(item):
            done.append(item)

        q = UploadQueue(process, settle_seconds=SETTLE)
        # Arrival order differs from message order, all inside one settle window.
        for msg_id in (13, 11, 14, 10, 12):
            q.submit((0, 1, msg_id), msg_id)
        await asyncio.sleep(SETTLE * 4)
        return done

    assert _run(scenario()) == [10, 11, 12, 13, 14]


def test_item_arriving_while_another_is_processed_waits_its_turn():
    async def scenario():
        done: list[str] = []
        gate = asyncio.Event()

        async def process(item):
            if item == "first":
                await gate.wait()  # a slow save, like a server that is waking up
            done.append(item)

        q = UploadQueue(process, settle_seconds=SETTLE)
        q.submit((0, 1, 1), "first")
        await asyncio.sleep(SETTLE * 2)  # "first" is now being processed
        q.submit((0, 1, 3), "third")
        q.submit((0, 1, 2), "second")
        await asyncio.sleep(SETTLE * 2)
        gate.set()
        await asyncio.sleep(SETTLE * 4)
        return done

    assert _run(scenario()) == ["first", "second", "third"]


def test_a_failing_item_does_not_stop_the_queue():
    async def scenario():
        done: list[int] = []

        async def process(item):
            if item == 2:
                raise RuntimeError("database asleep")
            done.append(item)

        q = UploadQueue(process, settle_seconds=SETTLE)
        for n in (1, 2, 3):
            q.submit((0, 1, n), n)
        await asyncio.sleep(SETTLE * 4)
        return done

    assert _run(scenario()) == [1, 3]


def test_submit_reports_how_many_were_already_waiting():
    async def scenario():
        async def process(_item):
            await asyncio.sleep(0.2)

        q = UploadQueue(process, settle_seconds=SETTLE)
        ahead = [q.submit((0, 1, n), n) for n in (1, 2, 3)]
        await asyncio.sleep(SETTLE * 3)
        return ahead

    # The first item is counted as ahead of the second while it is being processed.
    assert _run(scenario()) == [0, 1, 2]


def test_later_burst_starts_after_the_settle_window_not_before():
    async def scenario():
        started: list[float] = []
        t0 = asyncio.get_running_loop().time()

        async def process(item):
            started.append(asyncio.get_running_loop().time() - t0)

        q = UploadQueue(process, settle_seconds=0.2)
        q.submit((0, 1, 1), 1)
        await asyncio.sleep(0.5)
        return started

    started = _run(scenario())
    assert len(started) == 1
    assert started[0] >= 0.2  # nothing is taken before the burst has settled


def test_settle_deadline_uses_oldest_pending_arrival_and_preserves_sort_order(monkeypatch):
    async def scenario():
        now = 0.0
        arrivals = iter([(0.75, 1), (1.5, 2)])
        next_arrival = next(arrivals, None)
        started = []

        async def process(item):
            started.append((now, item))

        async def sleep(delay):
            nonlocal now, next_arrival
            wake = now + delay
            while next_arrival is not None and next_arrival[0] <= wake:
                now, msg_id = next_arrival
                q.submit((msg_id,), msg_id)
                next_arrival = next(arrivals, None)
            now = wake

        monkeypatch.setattr(
            upload_queue, "asyncio", SimpleNamespace(
                get_running_loop=asyncio.get_running_loop, sleep=sleep,
                CancelledError=asyncio.CancelledError,
            ),
        )
        q = UploadQueue(process, settle_seconds=1.0, clock=lambda: now)
        q.submit((3,), 3)
        await q._task
        return started

    # At 2s the first arrival is still pending, so the heap yields the first two
    # messages in send order without restarting the deadline after the first pop.
    assert _run(scenario()) == [(2.0, 1), (2.0, 2), (2.0, 3)]


# ───────────── the bot handler: a forwarded burst keeps its order ─────────────

class _Reply:
    def __init__(self, text: str):
        self.text = text
        self.edits: list[str] = []

    async def edit(self, text: str):
        self.edits.append(text)


def _message(msg_id: int, sent_second: int, *, document=False, name="movie.mkv"):
    from datetime import datetime
    from types import SimpleNamespace

    media = SimpleNamespace(file_name=name, file_size=1000 + msg_id, file_id=f"f{msg_id}",
                            file_unique_id=f"u{msg_id}", mime_type="video/x-matroska",
                            duration=10, width=1, height=1, thumbs=None)
    replies: list[_Reply] = []

    async def reply(text):
        r = _Reply(text)
        replies.append(r)
        return r

    msg = SimpleNamespace(
        id=msg_id, date=datetime(2026, 12, 24, 10, 0, sent_second), chat=SimpleNamespace(id=77),
        video=media, audio=None, document=None, photo=None, reply=reply, from_user=None,
    )
    msg.replies = replies
    return msg


def test_handler_queues_a_forwarded_burst_in_send_order(monkeypatch):
    from app import bot

    async def scenario():
        saved: list[int] = []

        async def process(item):
            msg, _media, _status, _queued = item
            saved.append(msg.id)

        async def allowed(_message):
            return True

        monkeypatch.setattr(bot, "require_active_member", allowed)
        monkeypatch.setattr(bot, "upload_queue", UploadQueue(process, settle_seconds=SETTLE))

        # Telegram sends 10, 11, 12 in that order; they reach the handler shuffled.
        for msg in (_message(12, 3), _message(10, 1), _message(11, 2)):
            await bot.handle_file(None, msg)
        await asyncio.sleep(SETTLE * 4)
        return saved

    assert _run(scenario()) == [10, 11, 12]


def test_queued_upload_reports_its_place_and_then_processing(monkeypatch):
    from app import bot

    async def scenario():
        gate = asyncio.Event()

        async def process(item):
            msg, _media, status, queued = item
            if queued:
                await status.edit("📥 Processing file...")
            await gate.wait()

        async def allowed(_message):
            return True

        monkeypatch.setattr(bot, "require_active_member", allowed)
        monkeypatch.setattr(bot, "upload_queue", UploadQueue(process, settle_seconds=SETTLE))
        first = _message(1, 1)
        second = _message(2, 2)
        await bot.handle_file(None, first)
        await asyncio.sleep(SETTLE * 2)
        await bot.handle_file(None, second)
        gate.set()
        await asyncio.sleep(SETTLE * 3)
        return first, second

    first, second = _run(scenario())
    assert first.replies[0].text == "📥 Processing file..."
    assert second.replies[0].text == "⏳ Queued: 1 ahead of this file."


def test_sort_key_orders_by_send_time_then_message_id():
    from app import bot

    early = _message(50, 1)
    later = _message(40, 2)  # lower id but sent later: must come after
    assert bot._upload_sort_key(early) < bot._upload_sort_key(later)
    same_second_a = _message(7, 5)
    same_second_b = _message(8, 5)
    assert bot._upload_sort_key(same_second_a) < bot._upload_sort_key(same_second_b)
