"""
CalDAV sync — this is the iCloud path (also works for Fastmail, Nextcloud, etc).

iCloud setup:
  1. Go to appleid.apple.com -> Sign-In & Security -> App-Specific Passwords.
  2. Generate one for "FamilyHub". Use it (NOT your real Apple password) below.
  3. CalDAV URL for iCloud: https://caldav.icloud.com/

Requires: pip install caldav icalendar
"""
from datetime import datetime, timedelta
from typing import List, Dict

try:
    import caldav
except ImportError:
    caldav = None


def fetch_caldav_events(url: str, username: str, password: str,
                        days_ahead: int = 30, days_back: int = 0) -> List[Dict]:
    """Return normalized events from a CalDAV server."""
    if caldav is None:
        raise RuntimeError("pip install caldav icalendar")

    client = caldav.DAVClient(url=url, username=username, password=password)
    principal = client.principal()
    base = datetime.now()
    start = base - timedelta(days=days_back)
    end = base + timedelta(days=days_ahead)

    events: List[Dict] = []
    for cal in principal.calendars():
        try:
            results = cal.search(start=start, end=end, event=True, expand=True)
        except Exception:
            continue
        for ev in results:
            comp = ev.icalendar_component
            dtstart = comp.get("dtstart")
            dtend = comp.get("dtend")
            events.append({
                "id": str(comp.get("uid", "")),
                "title": str(comp.get("summary", "(no title)")),
                "start": _local(dtstart.dt).isoformat() if dtstart else None,
                "end": _local(dtend.dt).isoformat() if dtend else None,
                "source": "icloud",
                "recurring_instance": bool(comp.get("recurrence-id") or comp.get("rrule")),
                "all_day": _is_all_day(dtstart.dt) if dtstart else False,
                "location": str(comp.get("location")) if comp.get("location") else None,
            })
    return events


def _is_all_day(dt) -> bool:
    return not hasattr(dt, "hour")


def _local(dt):
    """Everything else in FamilyHub is plain local time: an invite stored in UTC (5 PM here = 10 PM UTC) must say 5 PM."""
    return dt.astimezone().replace(tzinfo=None) if getattr(dt, "tzinfo", None) else dt


def _text(v) -> str:
    return str(v).replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r", "").replace("\n", "\\n")


def list_event_calendars(url, username, password) -> List[str]:
    """Names of the account's calendars that hold events (not Reminders lists)."""
    if caldav is None:
        raise RuntimeError("pip install caldav icalendar")
    client = caldav.DAVClient(url=url, username=username, password=password)
    names = []
    for c in client.principal().calendars():
        try:
            comps = c.get_supported_components() or []
        except Exception:
            comps = []
        if comps and "VEVENT" not in comps:
            continue
        if c.name:
            names.append(c.name)
    return names


def create_caldav_event(url, username, password, title, start_iso, end_iso,
                        calendar_name=None, all_day=False, description=None, location=None, recurrence=None):
    """Create an event on a CalDAV calendar (iCloud write-back)."""
    if caldav is None:
        raise RuntimeError("pip install caldav icalendar")
    import uuid
    from datetime import datetime
    client = caldav.DAVClient(url=url, username=username, password=password)
    principal = client.principal()
    cals = principal.calendars()
    cal = cals[0]
    if calendar_name:
        for c in cals:
            if (c.name or "").lower() == calendar_name.lower():
                cal = c; break
        else:
            for c in cals:
                if calendar_name.lower() in (c.name or "").lower():
                    cal = c; break
    uid = str(uuid.uuid4())
    if all_day:
        ds = start_iso[:10].replace("-", ""); de = end_iso[:10].replace("-", "")
        when = f"DTSTART;VALUE=DATE:{ds}\nDTEND;VALUE=DATE:{de}\n"
    else:
        dt_start = datetime.fromisoformat(start_iso).strftime("%Y%m%dT%H%M%S")
        dt_end = datetime.fromisoformat(end_iso).strftime("%Y%m%dT%H%M%S")
        when = f"DTSTART:{dt_start}\nDTEND:{dt_end}\n"
    if recurrence:
        from .google_sync import _rrule
        rule = _rrule(recurrence, all_day)
        if not rule:
            raise ValueError("can't repeat that way on iCloud")      # the caller keeps it in FamilyHub instead, repeating
        when += rule[0].replace("T235959Z", "T235959") + "\n"         # DTSTART is local time, so UNTIL is too
    desc = ("DESCRIPTION:" + _text(description) + "\n") if description else ""
    if location:
        desc += "LOCATION:" + _text(location) + "\n"
    ical = (
        "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//FamilyHub//EN\n"
        f"BEGIN:VEVENT\nUID:{uid}\n{when}SUMMARY:{_text(title)}\n{desc}END:VEVENT\nEND:VCALENDAR"
    )
    cal.save_event(ical)
    return {"uid": uid}


def _find_event(principal, uid):
    """Locate a CalDAV event object by its UID across calendars."""
    for cal in principal.calendars():
        try:
            ev = cal.event_by_uid(uid)
            if ev:
                return ev
        except Exception:
            continue
    return None


def update_caldav_event(url, username, password, uid, title=None,
                        start_iso=None, end_iso=None, orig_start=None, orig_end=None):
    """Edit an existing iCloud/CalDAV event by UID."""
    if caldav is None:
        raise RuntimeError("pip install caldav icalendar")
    from datetime import datetime
    client = caldav.DAVClient(url=url, username=username, password=password)
    ev = _find_event(client.principal(), uid)
    if not ev:
        return {"error": "event not found", "uid": uid}
    inst = ev.icalendar_instance
    parts = [c for c in inst.subcomponents if c.name == "VEVENT"]
    comp = next((c for c in parts if not c.get("recurrence-id")), parts[0])      # the event itself, not one moved date
    if title is not None:
        comp["summary"] = title
    warning = None
    if start_iso:
        start, end, moved = _new_times(comp, start_iso, end_iso, orig_start, orig_end)
        if moved and comp.get("rrule"):
            # what's on screen is ONE date of the series; writing it here would drag the whole series there
            warning = "To change the day or time of a repeating iCloud event, use the Calendar app on your iPhone."
        elif moved:
            for k in ("dtstart", "dtend", "duration"):
                comp.pop(k, None)
            comp.add("dtstart", start)
            comp.add("dtend", end)
    ev.icalendar_instance = inst
    ev.save()
    return {"uid": uid, "updated": True, **({"warning": warning} if warning else {})}


def _new_times(comp, start_iso, end_iso, orig_start, orig_end):
    """(start, end, changed?) in the shape this event already uses: whole days, its own time zone, or plain local."""
    old = comp["dtstart"].dt

    def conv(iso):
        d = datetime.fromisoformat(iso)
        if len(iso) == 10:
            return d.date()
        return d.astimezone(old.tzinfo) if getattr(old, "tzinfo", None) else d
    start = conv(start_iso)
    end = conv(end_iso) if end_iso else (start + timedelta(days=1) if len(start_iso) == 10 else start + timedelta(hours=1))
    same = lambda a, b: bool(a and b) and (a[:10] == b[:10] if len(a) == 10 or len(b) == 10 else a[:16] == b[:16])
    changed = not (same(start_iso, orig_start) and (not end_iso or same(end_iso, orig_end or end_iso)))
    return start, end, changed


def delete_caldav_event(url, username, password, uid):
    """Delete an iCloud/CalDAV event by UID."""
    if caldav is None:
        raise RuntimeError("pip install caldav icalendar")
    client = caldav.DAVClient(url=url, username=username, password=password)
    ev = _find_event(client.principal(), uid)
    if not ev:
        return {"error": "event not found", "uid": uid}
    ev.delete()
    return {"uid": uid, "deleted": True}
