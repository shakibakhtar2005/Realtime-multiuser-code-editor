import { io } from "socket.io-client";

export const initSocket = async () => {
    return io(window.location.origin, {
        timeout: 10000,
        reconnection: true,
        reconnectionAttempts: Infinity,
    });
};