-- Initial schema for WatchTogether.
-- Mirrors docs/DATABASE.md.

CREATE TABLE rooms (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code              VARCHAR(12)  NOT NULL,
    title             VARCHAR(80),
    status            VARCHAR(16)  NOT NULL DEFAULT 'active',
    max_participants  SMALLINT     NOT NULL DEFAULT 10,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    closed_at         TIMESTAMPTZ,
    last_activity_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uq_rooms_code UNIQUE (code),
    CONSTRAINT ck_rooms_code_format CHECK (code ~ '^[a-z0-9]{8,12}$'),
    CONSTRAINT ck_rooms_status CHECK (status IN ('active', 'closed')),
    CONSTRAINT ck_rooms_max_participants CHECK (max_participants BETWEEN 2 AND 10),
    CONSTRAINT ck_rooms_closed_at CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);

CREATE INDEX ix_rooms_status_last_activity ON rooms (status, last_activity_at);

CREATE TABLE participants (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id          UUID         NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    display_name     VARCHAR(32)  NOT NULL,
    role             VARCHAR(8)   NOT NULL DEFAULT 'member',
    token_hash       VARCHAR(64)  NOT NULL,
    joined_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    connected_at     TIMESTAMPTZ,
    disconnected_at  TIMESTAMPTZ,
    last_seen_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    left_at          TIMESTAMPTZ,
    CONSTRAINT ck_participants_role CHECK (role IN ('owner', 'member')),
    CONSTRAINT ck_participants_display_name CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 32),
    CONSTRAINT ck_participants_token_hash CHECK (token_hash ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX uq_participants_token_hash ON participants (token_hash);
CREATE UNIQUE INDEX uq_participants_room_display_name
    ON participants (room_id, lower(display_name))
    WHERE left_at IS NULL;
CREATE UNIQUE INDEX uq_participants_room_owner
    ON participants (room_id)
    WHERE role = 'owner';
CREATE INDEX ix_participants_room_id ON participants (room_id);

CREATE TABLE playback_states (
    room_id                    UUID PRIMARY KEY REFERENCES rooms (id) ON DELETE CASCADE,
    video_id                   VARCHAR(11),
    is_playing                 BOOLEAN          NOT NULL DEFAULT false,
    position_seconds           DOUBLE PRECISION NOT NULL DEFAULT 0,
    revision                   INTEGER          NOT NULL DEFAULT 0,
    updated_at                 TIMESTAMPTZ      NOT NULL DEFAULT now(),
    updated_by_participant_id  UUID REFERENCES participants (id) ON DELETE SET NULL,
    CONSTRAINT ck_playback_video_id CHECK (video_id IS NULL OR video_id ~ '^[A-Za-z0-9_-]{11}$'),
    CONSTRAINT ck_playback_position CHECK (position_seconds >= 0 AND position_seconds <= 86400),
    CONSTRAINT ck_playback_revision CHECK (revision >= 0),
    CONSTRAINT ck_playback_without_video CHECK (
        video_id IS NOT NULL OR (is_playing = false AND position_seconds = 0)
    )
);

CREATE INDEX ix_playback_updated_by ON playback_states (updated_by_participant_id);

CREATE TABLE messages (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    room_id            UUID          NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    participant_id     UUID          NOT NULL REFERENCES participants (id) ON DELETE CASCADE,
    text               VARCHAR(500)  NOT NULL,
    client_message_id  UUID,
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT ck_messages_text CHECK (char_length(btrim(text)) BETWEEN 1 AND 500)
);

CREATE INDEX ix_messages_room_id_id ON messages (room_id, id DESC);
CREATE UNIQUE INDEX uq_messages_participant_client_id
    ON messages (participant_id, client_message_id)
    WHERE client_message_id IS NOT NULL;
