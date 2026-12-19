/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import * as DataStore from "@api/DataStore";
import { findGroupChildrenByChildId, NavContextMenuPatchCallback } from "@api/ContextMenu";
import { addServerListElement, removeServerListElement, ServerListItem, ServerListRenderPosition } from "@api/ServerList";
import { Button } from "@components/Button";
import { BookCheckIcon } from "@components/Icons";
import ErrorBoundary from "@components/ErrorBoundary";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import type { Message, RenderModalProps } from "@vencord/discord-types";
import { findByPropsLazy } from "@webpack";
import { ChannelStore, GuildStore, Menu, MessageStore, Modal, closeModal, openModal, showToast, useEffect, useState } from "@webpack/common";

interface FollowUpTask {
    messageId: string;
    channelId: string;
    savedAt: number;
    completed: boolean;
}

interface MessageContextMenuProps {
    message: Message;
}

interface MessageNavigation {
    jumpToMessage(options: {
        channelId: string;
        messageId: string;
        flash: boolean;
        jumpType: "INSTANT";
    }): void;
}

interface FollowUpModalProps {
    rootProps: RenderModalProps;
    close(): void;
}

const STORAGE_KEY = "items";
const taskStore = DataStore.createStore("FollowUp", "tasks");
const logger = new Logger("FollowUp");
const cl = classNameFactory("vc-followup-");
const messageNavigation = findByPropsLazy("jumpToMessage") as MessageNavigation;

function isFollowUpTask(value: unknown): value is FollowUpTask {
    if (typeof value !== "object" || value === null) return false;

    return "messageId" in value
        && typeof value.messageId === "string"
        && "channelId" in value
        && typeof value.channelId === "string"
        && "savedAt" in value
        && typeof value.savedAt === "number"
        && "completed" in value
        && typeof value.completed === "boolean";
}

function normalizeTasks(value: unknown): FollowUpTask[] {
    return Array.isArray(value) ? value.filter(isFollowUpTask) : [];
}

function loadTasks(): Promise<FollowUpTask[]> {
    return DataStore.get<FollowUpTask[]>(STORAGE_KEY, taskStore).then(normalizeTasks);
}

function updateTasks(updater: (tasks: FollowUpTask[]) => FollowUpTask[]): Promise<void> {
    return DataStore.update<FollowUpTask[]>(STORAGE_KEY, current => updater(normalizeTasks(current)), taskStore);
}

async function saveMessage(message: Message): Promise<void> {
    let alreadySaved = false;

    try {
        await updateTasks(tasks => {
            alreadySaved = tasks.some(task => task.messageId === message.id);
            if (alreadySaved) return tasks;

            return [{
                messageId: message.id,
                channelId: message.channel_id,
                savedAt: Date.now(),
                completed: false
            }, ...tasks];
        });

        if (alreadySaved) {
            showToast({ text: "Already saved to FollowUp" });
        } else {
            showToast({ text: "Saved to FollowUp", variant: "success" });
        }
    } catch (error) {
        logger.error("Failed to save message", error);
        showToast({ text: "Couldn't save this message", variant: "critical" });
    }
}

function jumpToTask(task: FollowUpTask): void {
    if (!ChannelStore.getChannel(task.channelId)) {
        showToast({ text: "This channel is unavailable", variant: "critical" });
        return;
    }

    try {
        messageNavigation.jumpToMessage({
            channelId: task.channelId,
            messageId: task.messageId,
            flash: true,
            jumpType: "INSTANT"
        });
    } catch (error) {
        logger.error("Failed to open saved message", error);
        showToast({ text: "Couldn't open this message", variant: "critical" });
    }
}

const patchMessageContextMenu: NavContextMenuPatchCallback = (children, { message }: MessageContextMenuProps) => {
    const item = (
        <Menu.MenuItem
            id="followup-save-message"
            key="followup-save-message"
            label="Save to FollowUp"
            leadingAccessory={{ type: "icon", icon: BookCheckIcon }}
            action={() => void saveMessage(message)}
        />
    );

    const group = findGroupChildrenByChildId("bookmark", children);
    (group ?? children).push(item);
};

function FollowUpButton() {
    return (
        <ServerListItem
            id="vc-followup-button"
            icon={BookCheckIcon}
            tooltip="FollowUp"
            aria-label="Open FollowUp"
            onClick={openFollowUpModal}
        />
    );
}

function FollowUpModalInner({ rootProps, close }: FollowUpModalProps) {
    const [tasks, setTasks] = useState<FollowUpTask[] | null>(null);
    const [showCompleted, setShowCompleted] = useState(false);

    useEffect(() => {
        let cancelled = false;

        void loadTasks().then(value => {
            if (!cancelled) setTasks(value);
        }).catch(error => {
            logger.error("Failed to load tasks", error);
            if (!cancelled) setTasks([]);
            showToast({ text: "Couldn't load FollowUp", variant: "critical" });
        });

        return () => {
            cancelled = true;
        };
    }, []);

    async function mutate(updater: (current: FollowUpTask[]) => FollowUpTask[]) {
        try {
            await updateTasks(updater);
            setTasks(await loadTasks());
        } catch (error) {
            logger.error("Failed to update tasks", error);
            showToast({ text: "Couldn't update FollowUp", variant: "critical" });
        }
    }

    const visibleTasks = (tasks ?? []).filter(task => task.completed === showCompleted);

    return (
        <Modal
            {...rootProps}
            size="md"
            title="FollowUp"
            actions={[{ text: "Close", variant: "secondary", onClick: close }]}
        >
            <div className={cl("modal")}>
                <div className={cl("tabs")}>
                    <Button
                        size="small"
                        variant={showCompleted ? "secondary" : "primary"}
                        onClick={() => setShowCompleted(false)}
                    >
                        Open ({(tasks ?? []).filter(task => !task.completed).length})
                    </Button>
                    <Button
                        size="small"
                        variant={showCompleted ? "primary" : "secondary"}
                        onClick={() => setShowCompleted(true)}
                    >
                        Completed ({(tasks ?? []).filter(task => task.completed).length})
                    </Button>
                </div>
                {tasks === null ? (
                    <div className={cl("empty")}>Loading FollowUp…</div>
                ) : visibleTasks.length === 0 ? (
                    <div className={cl("empty")}>
                        {showCompleted ? "Completed tasks will appear here." : "Right-click a message and choose Save to FollowUp."}
                    </div>
                ) : (
                    <div className={cl("list")}>
                        {visibleTasks.map(task => {
                            const message = MessageStore.getMessage(task.channelId, task.messageId);
                            const channel = ChannelStore.getChannel(task.channelId);
                            const guild = channel?.guild_id ? GuildStore.getGuild(channel.guild_id) : null;
                            const location = channel?.guild_id
                                ? `${guild?.name ?? "Server"} · #${channel.name ?? "channel"}`
                                : channel?.name ?? "Direct message";
                            const preview = message?.content?.trim();

                            return (
                                <div className={cl("item")} key={task.messageId}>
                                    <div className={cl("preview")}>
                                        {!message
                                            ? "Message preview is unavailable in the current cache."
                                            : preview
                                                ? preview.length > 320 ? `${preview.slice(0, 320)}…` : preview
                                                : "This message has no text content."}
                                    </div>
                                    <div className={cl("meta")}>
                                        {location} · Saved {new Date(task.savedAt).toLocaleString()}
                                    </div>
                                    <div className={cl("actions")}>
                                        <Button size="small" variant="secondary" onClick={() => {
                                            close();
                                            jumpToTask(task);
                                        }}>
                                            Open
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => void mutate(current => current.map(item => item.messageId === task.messageId
                                                ? { ...item, completed: !showCompleted }
                                                : item))}
                                        >
                                            {showCompleted ? "Restore" : "Complete"}
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="dangerSecondary"
                                            onClick={() => void mutate(current => current.filter(item => item.messageId !== task.messageId))}
                                        >
                                            Delete
                                        </Button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </Modal>
    );
}

const FollowUpModal = ErrorBoundary.wrap(FollowUpModalInner, { noop: true });

function openFollowUpModal(): void {
    const key = openModal(props => (
        <FollowUpModal rootProps={props} close={() => closeModal(key)} />
    ));
}

export default definePlugin({
    name: "FollowUp",
    description: "Save Discord messages as local follow-up tasks and track their completion.",
    tags: ["Organisation", "Chat"],
    searchTerms: ["tasks", "todo", "message bookmark", "follow-up"],
    authors: [Devs.Eyad],
    dependencies: ["ServerListAPI"],
    contextMenus: {
        message: patchMessageContextMenu
    },

    start() {
        addServerListElement(ServerListRenderPosition.Above, FollowUpButton);
    },

    stop() {
        removeServerListElement(ServerListRenderPosition.Above, FollowUpButton);
    }
});
