import React, { useEffect, useRef } from 'react';

const VideoPlayer = ({ peer, username, isLocal = false }) => {
    const ref = useRef();

    useEffect(() => {
        if (!peer) return;

        if (isLocal) {
            ref.current.srcObject = peer; // peer is stream for local
        } else {
            peer.on('stream', stream => {
                ref.current.srcObject = stream;
            });
        }
    }, [peer, isLocal]);

    return (
        <div style={{ position: 'relative', width: '100%', marginBottom: '10px' }}>
            <video
                playsInline
                autoPlay
                ref={ref}
                muted={isLocal}
                style={{
                    width: '100%',
                    borderRadius: '8px',
                    border: isLocal ? '2px solid #4ade80' : '2px solid #3b82f6',
                    backgroundColor: '#000'
                }}
            />
            <div style={{
                position: 'absolute',
                bottom: '10px',
                left: '10px',
                backgroundColor: 'rgba(0,0,0,0.6)',
                color: 'white',
                padding: '2px 8px',
                borderRadius: '4px',
                fontSize: '12px'
            }}>
                {username} {isLocal ? '(You)' : ''}
            </div>
        </div>
    );
};

export default VideoPlayer;
