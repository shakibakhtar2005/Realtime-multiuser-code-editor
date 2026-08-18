import React, { useState, useRef, useEffect } from 'react';
import toast from 'react-hot-toast';
import Peer from 'simple-peer';

import ACTIONS from '../Actions';
import Client from '../components/Client';
import Editor from '../components/Editor';
import OutputBox from '../components/OutputBox';
import VideoPlayer from '../components/VideoPlayer';
import { initSocket } from '../socket';
import {
    useLocation,
    useNavigate,
    Navigate,
    useParams,
} from 'react-router-dom';

// Polyfill for simple-peer in CRA 5
import process from 'process';
window.process = process;

const EditorPage = () => {
    const socketRef = useRef(null);
    const codeRef = useRef(null);
    const [socketReady, setSocketReady] = useState(false);
    const location = useLocation();
    const { roomId } = useParams();

    const reactNavigator = useNavigate();

    const [clients, setClients] = useState([]);
    const [output, setOutput] = useState('');
    const [input, setInput] = useState('');
    const [language, setLanguage] = useState("javascript");

    // Video states
    const [peers, setPeers] = useState([]);
    const userVideo = useRef();
    const peersRef = useRef([]);
    const streamRef = useRef();

    const [audioEnabled, setAudioEnabled] = useState(true);
    const [videoEnabled, setVideoEnabled] = useState(true);

    const toggleAudio = () => {
        if (streamRef.current) {
            const audioTrack = streamRef.current.getAudioTracks()[0];
            if (audioTrack) {
                audioTrack.enabled = !audioTrack.enabled;
                setAudioEnabled(audioTrack.enabled);
            }
        }
    };

    const toggleVideo = () => {
        if (streamRef.current) {
            const videoTrack = streamRef.current.getVideoTracks()[0];
            if (videoTrack) {
                videoTrack.enabled = !videoTrack.enabled;
                setVideoEnabled(videoTrack.enabled);
            }
        }
    };

    async function runCode() {
        if (!codeRef.current?.trim()) {
            setOutput("Please write code");
            return;
        }
        if (!input.trim()) {
            setOutput("Please enter input");
            return;
        }
        setOutput("Running...");
        socketRef.current.emit("RUN_CODE", {
            code: codeRef.current,
            input,
            language,
        });
    }

    useEffect(() => {
        const init = async () => {
            // Get user media first
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
                streamRef.current = stream;
                if (userVideo.current) {
                    userVideo.current.srcObject = stream;
                }
            } catch (err) {
                console.warn("Could not get media:", err);
                toast.error("Could not access camera/microphone");
            }

            socketRef.current = await initSocket();
            setSocketReady(true);

            socketRef.current.on('connect_error', (err) => handleErrors(err));
            socketRef.current.on('connect_failed', (err) => handleErrors(err));

            function handleErrors(e) {
                console.log('socket error', e);
                toast.error('Socket connection failed, try again later.');
                reactNavigator('/');
            }

            socketRef.current.emit(ACTIONS.JOIN, {
                roomId,
                username: location.state?.username,
            });

            socketRef.current.on(
                ACTIONS.JOINED,
                ({ clients, username, socketId }) => {
                    if (username !== location.state?.username) {
                        toast.success(`${username} joined the room.`);
                        
                        // New user joined, we need to create a peer to them if we have media
                        if (streamRef.current) {
                            const peer = createPeer(socketId, socketRef.current.id, streamRef.current);
                            peersRef.current.push({
                                peerID: socketId,
                                peer,
                            });
                            setPeers(users => [...users, { peerID: socketId, peer, username }]);
                        }
                    }

                    setClients(clients);

                    // Sync code only if it's a new user joining
                    if (username !== location.state?.username) {
                        socketRef.current.emit(ACTIONS.SYNC_CODE, {
                            socketId,
                            code: codeRef.current || "",
                        });
                    }
                }
            );

            socketRef.current.on(ACTIONS.USER_JOINED_VIDEO, payload => {
                if (streamRef.current) {
                    const peer = addPeer(payload.signal, payload.callerID, streamRef.current);
                    peersRef.current.push({
                        peerID: payload.callerID,
                        peer,
                    });
                    const callerClient = clients.find(c => c.socketId === payload.callerID);
                    setPeers(users => [...users, { peerID: payload.callerID, peer, username: callerClient?.username || 'User' }]);
                }
            });

            socketRef.current.on(ACTIONS.RECEIVING_RETURNED_SIGNAL, payload => {
                const item = peersRef.current.find(p => p.peerID === payload.id);
                item?.peer.signal(payload.signal);
            });

            socketRef.current.on(
                ACTIONS.DISCONNECTED,
                ({ socketId, username }) => {
                    toast.success(`${username} left the room.`);
                    setClients((prev) => prev.filter((client) => client.socketId !== socketId));
                    
                    // Remove peer
                    const peerObj = peersRef.current.find(p => p.peerID === socketId);
                    if (peerObj) peerObj.peer.destroy();
                    peersRef.current = peersRef.current.filter(p => p.peerID !== socketId);
                    setPeers(peers => peers.filter(p => p.peerID !== socketId));
                }
            );

            socketRef.current.on("CODE_OUTPUT", (result) => {
                setOutput(result);
                socketRef.current.emit("SYNC_OUTPUT", { roomId, output: result });
            });

            socketRef.current.on("SYNC_LANGUAGE", (language) => setLanguage(language));
            socketRef.current.on("SYNC_INPUT", (input) => setInput(input));
            socketRef.current.on("SYNC_OUTPUT", (output) => setOutput(output));

            socketRef.current.on("ROOM_STATE", (data) => {
                setInput(data.input || "");
                setLanguage(data.language || "javascript");
                setOutput(data.output || "");
                codeRef.current = data.code || "";
            });
        };

        init();

        return () => {
            if (socketRef.current) {
                socketRef.current.disconnect();
                socketRef.current.off(ACTIONS.JOINED);
                socketRef.current.off(ACTIONS.DISCONNECTED);
            }
            if (streamRef.current) {
                streamRef.current.getTracks().forEach(track => track.stop());
            }
        };
    }, []);

    function createPeer(userToSignal, callerID, stream) {
        const peer = new Peer({
            initiator: true,
            trickle: false,
            stream,
        });

        peer.on("signal", signal => {
            socketRef.current.emit(ACTIONS.SENDING_SIGNAL, { userToSignal, callerID, signal });
        });

        return peer;
    }

    function addPeer(incomingSignal, callerID, stream) {
        const peer = new Peer({
            initiator: false,
            trickle: false,
            stream,
        });

        peer.on("signal", signal => {
            socketRef.current.emit(ACTIONS.RETURNING_SIGNAL, { signal, callerID });
        });

        peer.signal(incomingSignal);

        return peer;
    }

    async function copyRoomId() {
        try {
            await navigator.clipboard.writeText(roomId);
            toast.success('Room ID copied successfully');
        } catch (err) {
            toast.error('Could not copy Room ID');
        }
    }

    function leaveRoom() {
        reactNavigator('/');
    }

    if (!location.state) {
        return <Navigate to="/" />;
    }

    return (
        <div className="mainWrap">
            <div className="aside">
                <div className="asideInner" style={{ display: 'flex', flexDirection: 'column' }}>
                    <div className="logo">
                        <img className="logoImage" src="/code-sync.png" alt="logo" />
                    </div>

                    <h3>Connected</h3>
                    
                    <div className="videoList" style={{ flex: 1, overflowY: 'auto' }}>
                        {/* Local Video */}
                        <div style={{ position: 'relative', width: '100%', marginBottom: '10px' }}>
                            <video
                                playsInline
                                autoPlay
                                muted
                                ref={userVideo}
                                style={{
                                    width: '100%',
                                    borderRadius: '8px',
                                    border: '2px solid #4ade80',
                                    backgroundColor: '#000',
                                    opacity: videoEnabled ? 1 : 0.5
                                }}
                            />
                            <div style={{
                                position: 'absolute', bottom: '10px', left: '10px',
                                backgroundColor: 'rgba(0,0,0,0.6)', color: 'white',
                                padding: '2px 8px', borderRadius: '4px', fontSize: '12px'
                            }}>
                                {location.state.username} (You)
                            </div>
                            <div style={{ position: 'absolute', top: '10px', right: '10px', display: 'flex', gap: '5px' }}>
                                <button onClick={toggleAudio} style={{ background: audioEnabled ? '#4aed88' : '#ff4d4d', border: 'none', borderRadius: '50%', width: '30px', height: '30px', cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center' }} title={audioEnabled ? 'Mute' : 'Unmute'}>
                                    {audioEnabled ? '🎤' : '🔇'}
                                </button>
                                <button onClick={toggleVideo} style={{ background: videoEnabled ? '#4aed88' : '#ff4d4d', border: 'none', borderRadius: '50%', width: '30px', height: '30px', cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center' }} title={videoEnabled ? 'Turn off video' : 'Turn on video'}>
                                    {videoEnabled ? '📷' : '🚫'}
                                </button>
                            </div>
                        </div>

                        {/* Remote Videos */}
                        {peers.map((peer, index) => (
                            <VideoPlayer key={index} peer={peer.peer} username={peer.username} />
                        ))}
                    </div>
                </div>

                <button className="btn copyBtn" onClick={copyRoomId}>
                    Copy ROOM ID
                </button>
                <button className="btn leaveBtn" onClick={leaveRoom}>
                    Leave
                </button>
            </div>

            <div className="editorWrap" style={{ display: 'flex', height: '100%' }}>
                <div style={{ flex: 2, height:'100%', overflow: "hidden" }}>
                    <select
                        value={language}
                        onChange={(e) => {
                            setLanguage(e.target.value);
                            socketRef.current.emit("SYNC_LANGUAGE", { roomId, language: e.target.value });
                        }}
                        style={{ margin: '10px', padding: '8px', borderRadius: '5px' }}
                    >
                        <option value="javascript">JavaScript</option>
                        <option value="python">Python</option>
                        <option value="cpp">C++</option>
                        <option value="java">Java</option>
                    </select>
                    <button className="btn copyBtn" onClick={runCode} style={{ margin: '10px' }}>
                        Run Code
                    </button>
                    <Editor
                        socketRef={socketRef}
                        socketReady={socketReady}
                        roomId={roomId}
                        onCodeChange={(code) => { codeRef.current = code; }}
                        username={location.state?.username}
                    />
                </div>
                <div style={{
                    flex: 1, height: "100vh", overflowY: "auto", background: "#1c1e29",
                    borderLeft: "1px solid #333", padding: "10px", boxSizing: "border-box"
                }}>
                    <h2 style={{ color: "white" }}>Input</h2>
                    <textarea
                        value={input}
                        onChange={(e) => {
                            setInput(e.target.value);
                            socketRef.current.emit("SYNC_INPUT", { roomId, input: e.target.value });
                        }}
                        style={{
                            width: "100%", height: "150px", background: "#111", color: "white",
                            border: "1px solid #333", padding: "10px", boxSizing: "border-box", resize: "vertical"
                        }}
                    />
                    <h2 style={{ color: "white", marginTop: "20px" }}>Output</h2>
                    <OutputBox output={output} />
                </div>
            </div>
        </div>
    );
};

export default EditorPage;
