# Automations

For a robot, two event entities are the ones to build automations on: "Clean finished"
changes its state for every newly recorded clean, "Clean timeline" for every step
the robot reports while it cleans. See [Entities](entities.md) for all event
types and attributes. The examples for [wet-dry vacuums](#wet-dry-vacuums) are at the end.

Replace `event.my_vacuum_clean_finished` and `event.my_vacuum_clean_timeline`
with the entities of your vacuum (the ids are shown for an English system; with
another server language, such as Polish, they can differ). The live timeline
needs a supported robot, see [Robot support](entities.md#robot-support).

## When a clean has finished

```yaml
automation:
  - alias: Robot finished a clean
    mode: queued
    triggers:
      - trigger: state
        entity_id: event.my_vacuum_clean_finished
        to: ~
    conditions:
      - condition: template
        value_template: >
          {{ trigger.from_state is not none
             and trigger.from_state.state != 'unavailable'
             and trigger.to_state is not none
             and trigger.to_state.state != 'unavailable' }}
    actions:
      - action: notify.notify
        data:
          message: >
            {% set area = trigger.to_state.attributes.area_m2 %}
            {% set seconds = trigger.to_state.attributes.duration_s %}
            Clean {{ trigger.to_state.attributes.event_type }}:
            {{ '%s m²' | format(area) if area is not none else 'area unknown' }},
            {{ '%d minutes' | format(seconds // 60) if seconds is not none
               else 'duration unknown' }}.
```

- `to: ~` limits the trigger to changes of the state itself. Without it, a change
  of attributes alone, such as renaming the entity, would send the last clean
  again.
- The condition skips state changes that are not a new clean: the entity coming
  back from `unavailable` with its last event after a restart or reload, or when
  the vacuum is available again in Home Assistant, and the moments when it is
  added or removed. A clean recorded while the vacuum was unavailable fires
  after that, as its own state change.
- `mode: queued` keeps an event that comes while the automation still runs for the
  one before (up to 10 runs; `max:` raises it).
- To react only to one outcome, also require
  `trigger.to_state.attributes.event_type == 'interrupted'` (or `completed`).
- The event comes shortly after the clean on robots whose live timeline reports
  the end of the task, otherwise a few minutes after it. Cleans caught up on
  after a downtime arrive one by one, oldest first; see
  [Clean finished](entities.md#clean-finished-event-entity).
- A patrol is not a clean: it does not trigger this automation.

## Dashboard card for the last finished clean

A built-in Markdown card can show what the "Clean finished" entity last
reported (add a card, choose "Manual" and paste):

```yaml
type: markdown
title: Last finished clean
content: |
  {% set clean = 'event.my_vacuum_clean_finished' %}
  {% if state_attr(clean, 'record_id') is none %}
  No finished clean recorded yet.
  {% else %}
  {% set end = state_attr(clean, 'end') %}
  {% set seconds = state_attr(clean, 'duration_s') %}
  {% set area = state_attr(clean, 'area_m2') %}
  **{{ 'Completed' if is_state_attr(clean, 'event_type', 'completed') else 'Interrupted' }}**

  - Finished: {{ as_timestamp(end) | timestamp_custom('%d.%m.%Y %H:%M') if end else 'unknown' }}
  - Duration: {{ '%d min' | format(seconds // 60) if seconds is not none else 'unknown' }}
  - Area: {{ '%s m²' | format(area) if area is not none else 'unknown' }}
  {% endif %}
```

It shows the clean of the last event: normally the newest one, except after a
record that could only be read on a retry (see
[Clean finished](entities.md#clean-finished-event-entity)).

## When the robot enters a room

```yaml
automation:
  - alias: Robot entered a room
    mode: queued
    triggers:
      - trigger: state
        entity_id: event.my_vacuum_clean_timeline
        to: ~
    conditions:
      - condition: template
        value_template: >
          {{ trigger.from_state is not none
             and trigger.from_state.state != 'unavailable'
             and trigger.to_state is not none
             and trigger.to_state.attributes.event_type == 'segment_enter' }}
    actions:
      - action: notify.notify
        data:
          message: >
            Entered room {{ trigger.to_state.attributes.segment_id }},
            battery {{ trigger.to_state.attributes.battery }}%.
```

How it works:

- The trigger is a state trigger. The event entity changes state for every
  event, so the trigger fires for each one. `to: ~` leaves out changes of
  attributes alone, such as renaming the entity, which would otherwise run the
  automation again for the last step.
- One read can bring several steps at once. `mode: queued` handles them one after
  another; without it those that come while the automation runs are skipped. It holds up to
  10 runs; `max:` raises that.
- The condition picks the type. Change `segment_enter` to any other value from
  the [event types](entities.md#event-types).
- The other lines of the condition skip state changes that are not a new step.
  After a restart or a reload, and when the vacuum is available again in Home
  Assistant, the event entity comes back from `unavailable` with its last
  event, which would otherwise run the automation again. They also
  skip the moments when the entity is added or removed (no previous or no new
  state).
- The message reads the attributes of the event. `segment_id` is the room number
  the robot uses, not the room name. For a step that does not carry
  `segment_id` or `battery`, the message shows `None` in its place.

Steps arrive a little after they happened, so do not use them for anything that
has to react instantly. The `time` attribute holds the robot's own time of the
step.

## Empty the bin only after a clean at night

With the [settings of the dock](entities.md#settings-of-the-dock-select-entities) as
entities, an automation can change them. Enable "When to empty the bin" first; it is
disabled by default.

```yaml
automation:
  - alias: Quiet bin at night
    triggers:
      - trigger: time
        at: "21:00:00"
        id: night
      - trigger: time
        at: "08:00:00"
        id: day
    conditions:
      - condition: not
        conditions:
          - condition: state
            entity_id: select.my_vacuum_when_to_empty_the_bin
            state: unavailable
    actions:
      - action: select.select_option
        target:
          entity_id: select.my_vacuum_when_to_empty_the_bin
        data:
          option: "{{ 'after_clean' if trigger.id == 'night' else 'during_clean' }}"
```

- `during_clean` is there only if your vacuum offers it.
- The condition ends the run while the entity is unavailable, as when the vacuum is offline.
  Without it Home Assistant would leave the entity out with only a warning in the log, and the
  automation would go on as if the change had been made.
- If the vacuum is busy with other requests or does not confirm the change, the action ends with
  an error, which is in the trace of the automation. Nothing is tried again.
- To change more than one of these settings, use one action after another. At most two changes
  go at once, one being sent and one waiting; in a scene or in `parallel` a third ends with the
  error.

## Wet-dry vacuums

A wet-dry vacuum has [two entities of its own](entities.md#wet-dry-vacuums-event-and-binary-sensor) for automations. Both are
disabled by default: enable them on the device page of the vacuum first. In the examples replace
`event.my_vacuum_drying_finished`, `binary_sensor.my_vacuum_needs_a_self_clean` and `sensor.my_vacuum_error` with the entities of
your vacuum. All three were tried on a simulated vacuum only.

### When the drying has finished

```yaml
automation:
  - alias: Wet-dry vacuum is dry
    mode: queued
    triggers:
      - trigger: state
        entity_id: event.my_vacuum_drying_finished
        to: ~
    conditions:
      - condition: template
        value_template: >
          {{ trigger.from_state is not none
             and trigger.from_state.state != 'unavailable'
             and trigger.to_state is not none
             and trigger.to_state.state != 'unavailable' }}
    actions:
      - action: notify.notify
        data:
          message: The roller is dry.
```

- `to: ~` and the condition do the same as in [When a clean has finished](#when-a-clean-has-finished): they leave out a
  renamed entity, and one that comes back from `unavailable` with its last event.
- Only a drying that was seen to reach 100% counts. One that was stopped, or whose end was missed, sends nothing, and neither does a
  model that does not tell the percent; see [the entity](entities.md#wet-dry-vacuums-event-and-binary-sensor).

### When there was no self-clean for 30 minutes

```yaml
automation:
  - alias: Wet-dry vacuum needs a self-clean
    triggers:
      - trigger: state
        entity_id: binary_sensor.my_vacuum_needs_a_self_clean
        to: "on"
        for: "00:30:00"
        id: soon
      - trigger: state
        entity_id: binary_sensor.my_vacuum_needs_a_self_clean
        to: "on"
        for: "25:00:00"
        id: schedule
    conditions:
      - condition: template
        value_template: >
          {{ (trigger.id == 'schedule')
             == (state_attr('binary_sensor.my_vacuum_needs_a_self_clean', 'schedule_on') is true) }}
    actions:
      - action: notify.notify
        data:
          message: The wet-dry vacuum was used and has not cleaned itself yet.
```

- While a [schedule from the Roborock app](card.md#the-schedule-from-the-app) is on, the dock may still start by itself, perhaps
  hours later. The condition then lets only the second trigger through, after 25 hours, when a daily schedule has had its
  turn. Without a schedule, and while it is not known whether one is on, the reminder comes after 30 minutes.
- A schedule for some days of the week only may have its turn later than that, so the reminder can come too early.
- When the schedule is turned off, or one that runs once is over, between the 30 minutes and the 25 hours, no reminder comes.
- A vacuum left off its dock after a clean gives no reminder: that clean counts as paused until the vacuum is docked.
- After a restart of Home Assistant, a reload of the integration or a noticed loss of the connection to the Roborock cloud the state is
  `unknown` until the next clean or self-clean, as one may have been missed. A reminder that was waiting ends then and
  does not come.
- A self-clean ends the wait too. So does another clean, also one of under 30 seconds; the wait begins anew after it.

### When the vacuum has an error

This one uses the error sensor of the core Roborock integration, which says `none` when there is no error:

```yaml
automation:
  - alias: Wet-dry vacuum has an error
    mode: queued
    triggers:
      - trigger: state
        entity_id: sensor.my_vacuum_error
        not_to:
          - "none"
          - unknown
          - unavailable
    actions:
      - action: notify.notify
        data:
          message: "The wet-dry vacuum reports: {{ state_translated('sensor.my_vacuum_error') }}"
```

- Core asks the vacuum about once a minute, so an error can come up to a minute late, and one that is gone sooner may not come at all.
- An error that is still there when the sensor comes back from `unavailable`, as after a restart or a sleep of the vacuum, is told once more.
