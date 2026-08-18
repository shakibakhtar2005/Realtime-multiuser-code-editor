import React, { useEffect ,useRef} from 'react'
import Codemirror from 'codemirror';

import 'codemirror/lib/codemirror.css';
import 'codemirror/theme/dracula.css';
import 'codemirror/mode/javascript/javascript';
import 'codemirror/addon/edit/closetag';
import 'codemirror/addon/edit/closebrackets';
import ACTIONS from '../Actions';

// 8 vibrant, distinct cursor colors
const CURSOR_COLORS = [
    '#FF6B6B', // coral red
    '#4ECDC4', // teal
    '#FFD93D', // golden yellow
    '#6C5CE7', // purple
    '#FF85A2', // pink
    '#00D2FF', // cyan
    '#A8E063', // lime green
    '#FF9F43', // orange
];

function getColorForSocketId(socketId) {
    let hash = 0;
    for (let i = 0; i < socketId.length; i++) {
        hash = socketId.charCodeAt(i) + ((hash << 5) - hash);
    }
    return CURSOR_COLORS[Math.abs(hash) % CURSOR_COLORS.length];
}

const Editor=({socketRef,socketReady,roomId,onCodeChange, username}) => {
    const editorRef=useRef(null);
    const pendingCodeRef = useRef("");

    // Store remote cursor bookmarks and selection marks keyed by socketId
    const remoteCursorsRef = useRef({}); // { [socketId]: { bookmark, labelEl, hideTimer } }
    const remoteSelectionsRef = useRef({}); // { [socketId]: [TextMarker] }

    useEffect(()=>{
        async function init(){
            editorRef.current=Codemirror.fromTextArea(
                document.getElementById('realtimeEditor'),
                {
                    mode: {name:'javascript', json:true},
                    theme:'dracula',
                    autoCloseTags: true,
                    autoCloseBrackets:true,
                    lineNumbers:true,
                }

            );
            if (pendingCodeRef.current) {
                editorRef.current.setValue(
                    pendingCodeRef.current
                );
            }
           

           
            editorRef.current.on('change', (instance, changes) => {

                const { origin } = changes;
                const code = instance.getValue();

                onCodeChange(code);

                if (origin !== 'setValue') {

                    socketRef.current.emit(ACTIONS.CODE_CHANGE, {
                        roomId,
                        code,
                    });
                }
            });

            // Emit local cursor position on every cursor activity
            editorRef.current.on('cursorActivity', (instance) => {
                if (!socketRef.current) return;

                const cursor = instance.getCursor();
                socketRef.current.emit(ACTIONS.CURSOR_CHANGE, {
                    roomId,
                    cursor: { line: cursor.line, ch: cursor.ch },
                });

                // Also emit selection if any
                const selections = instance.listSelections();
                if (selections && selections.length > 0) {
                    const sel = selections[0];
                    socketRef.current.emit(ACTIONS.SELECTION_CHANGE, {
                        roomId,
                        selection: {
                            anchor: { line: sel.anchor.line, ch: sel.anchor.ch },
                            head: { line: sel.head.line, ch: sel.head.ch },
                        },
                    });
                }
            });
           
            
        }
       

        init();

    },[]);

    // --- Helper: render a remote cursor ---
    function renderRemoteCursor(socketId, cursorUsername, pos) {
        const cm = editorRef.current;
        if (!cm) return;

        const color = getColorForSocketId(socketId);

        // Remove old bookmark if it exists
        if (remoteCursorsRef.current[socketId]?.bookmark) {
            remoteCursorsRef.current[socketId].bookmark.clear();
        }
        // Clear any existing hide timer
        if (remoteCursorsRef.current[socketId]?.hideTimer) {
            clearTimeout(remoteCursorsRef.current[socketId].hideTimer);
        }

        // Create cursor bar element
        const cursorEl = document.createElement('span');
        cursorEl.className = 'remote-cursor';
        cursorEl.style.borderLeftColor = color;
        cursorEl.style.setProperty('--cursor-color', color);

        // Create label element
        const labelEl = document.createElement('span');
        labelEl.className = 'remote-cursor-label';
        labelEl.textContent = cursorUsername || 'User';
        labelEl.style.backgroundColor = color;
        labelEl.style.color = isLightColor(color) ? '#1a1a2e' : '#fff';

        cursorEl.appendChild(labelEl);

        // Place bookmark
        const bookmark = cm.setBookmark(pos, {
            widget: cursorEl,
            insertLeft: true,
        });

        // Show the label, then hide it after 2 seconds
        labelEl.classList.add('visible');
        const hideTimer = setTimeout(() => {
            labelEl.classList.remove('visible');
        }, 2000);

        remoteCursorsRef.current[socketId] = { bookmark, labelEl, hideTimer };
    }

    // --- Helper: render a remote selection ---
    function renderRemoteSelection(socketId, selection) {
        const cm = editorRef.current;
        if (!cm) return;

        const color = getColorForSocketId(socketId);

        // Clear old selection marks
        if (remoteSelectionsRef.current[socketId]) {
            remoteSelectionsRef.current[socketId].forEach((mark) => mark.clear());
        }

        const { anchor, head } = selection;

        // Only mark if anchor !== head (actual selection)
        if (anchor.line === head.line && anchor.ch === head.ch) {
            remoteSelectionsRef.current[socketId] = [];
            return;
        }

        // Determine from/to order
        let from, to;
        if (
            anchor.line < head.line ||
            (anchor.line === head.line && anchor.ch < head.ch)
        ) {
            from = anchor;
            to = head;
        } else {
            from = head;
            to = anchor;
        }

        const mark = cm.markText(from, to, {
            css: `background-color: ${hexToRgba(color, 0.25)}`,
            className: `remote-selection-${socketId.replace(/[^a-zA-Z0-9]/g, '')}`,
        });

        remoteSelectionsRef.current[socketId] = [mark];
    }

    // --- Helper: remove a remote user's cursor & selection ---
    function removeRemoteUser(socketId) {
        if (remoteCursorsRef.current[socketId]) {
            if (remoteCursorsRef.current[socketId].bookmark) {
                remoteCursorsRef.current[socketId].bookmark.clear();
            }
            if (remoteCursorsRef.current[socketId].hideTimer) {
                clearTimeout(remoteCursorsRef.current[socketId].hideTimer);
            }
            delete remoteCursorsRef.current[socketId];
        }
        if (remoteSelectionsRef.current[socketId]) {
            remoteSelectionsRef.current[socketId].forEach((mark) => mark.clear());
            delete remoteSelectionsRef.current[socketId];
        }
    }

    useEffect(() => {
        const socket = socketRef.current;
        if (!socket) return;

        const handleCodeChange = ({ code }) => {
            if (code === null || code === undefined) return;

            if (editorRef.current) {
                if (code !== editorRef.current.getValue()) {
                    editorRef.current.setValue(code);
                }
            } else {
                // Editor not mounted yet, stash it for init() to apply
                pendingCodeRef.current = code;
            }
        };

        const handleRoomState = (data) => {
            const code = data?.code || "";

            if (editorRef.current) {
                editorRef.current.setValue(code);
            } else {
                pendingCodeRef.current = code;
            }
        };

        const handleCursorChange = ({ socketId, username: cursorUsername, cursor }) => {
            if (!editorRef.current) return;
            renderRemoteCursor(socketId, cursorUsername, cursor);
        };

        const handleSelectionChange = ({ socketId, username: selUsername, selection }) => {
            if (!editorRef.current) return;
            renderRemoteSelection(socketId, selection);
        };

        const handleDisconnected = ({ socketId }) => {
            removeRemoteUser(socketId);
        };

        socket.on(ACTIONS.CODE_CHANGE, handleCodeChange);
        socket.on("ROOM_STATE", handleRoomState);
        socket.on(ACTIONS.CURSOR_CHANGE, handleCursorChange);
        socket.on(ACTIONS.SELECTION_CHANGE, handleSelectionChange);
        socket.on(ACTIONS.DISCONNECTED, handleDisconnected);

        return () => {
            socket.off(ACTIONS.CODE_CHANGE, handleCodeChange);
            socket.off("ROOM_STATE", handleRoomState);
            socket.off(ACTIONS.CURSOR_CHANGE, handleCursorChange);
            socket.off(ACTIONS.SELECTION_CHANGE, handleSelectionChange);
            socket.off(ACTIONS.DISCONNECTED, handleDisconnected);
        };

    }, [socketReady, socketRef]);
    return <textarea id="realtimeEditor"></textarea>
};

// --- Utility: hex color to rgba string ---
function hexToRgba(hex, alpha) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// --- Utility: detect if a hex color is light ---
function isLightColor(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.6;
}

export default Editor


























