import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const resolveSocketUrl = () => {
  if (process.env.REACT_APP_SOCKET_URL) {
    return process.env.REACT_APP_SOCKET_URL;
  }
  const apiUrl = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';
  return apiUrl.replace(/\/api\/?$/, '');
};

export function useSocketSeats(showtimeId) {
  const token = typeof window !== 'undefined' ? window.localStorage.getItem('cinema_token') : null;
  const socketRef = useRef(null);
  const [socketId, setSocketId] = useState(null);
  const [connected, setConnected] = useState(false);
  const [holds, setHolds] = useState([]);
  const [rejectedSeat, setRejectedSeat] = useState(null);
  const clearRejectedSeat = useCallback(() => setRejectedSeat(null), []);

  useEffect(() => {
    if (!showtimeId) return undefined;

    const socket = io(resolveSocketUrl(), {
      transports: ['websocket', 'polling'],
      withCredentials: true,
      auth: token ? { token } : {},
    });
    socketRef.current = socket;

    const handleConnect = () => {
      setConnected(true);
      setSocketId(socket.id || null);
      socket.emit('showtime:join', { showtimeId });
    };

    const handleDisconnect = () => {
      setConnected(false);
    };

    const handleSeatHolds = (payload) => {
      if (!payload || String(payload.showtimeId) !== String(showtimeId)) return;
      setHolds(Array.isArray(payload.holds) ? payload.holds : []);
    };
    const handleHoldRejected = (payload) => {
      if (!payload || String(payload.showtimeId) !== String(showtimeId)) return;
      setRejectedSeat(payload);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('seat:holds', handleSeatHolds);
    socket.on('seat:hold-rejected', handleHoldRejected);

    if (socket.connected) {
      handleConnect();
    }

    return () => {
      socket.emit('showtime:leave', { showtimeId });
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('seat:holds', handleSeatHolds);
      socket.off('seat:hold-rejected', handleHoldRejected);
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
      setSocketId(null);
      setHolds([]);
    };
  }, [showtimeId, token]);

  const emitSeatHold = useCallback(
    (seat, action = 'hold') => {
      if (!socketRef.current || !showtimeId || !seat) return;
      socketRef.current.emit('seat:holding', {
        showtimeId,
        row: seat.row,
        number: seat.number,
        action,
      });
    },
    [showtimeId]
  );

  const heldByOthers = useMemo(
    () => holds.filter((h) => !socketId || h.socketId !== socketId),
    [holds, socketId]
  );

  return {
    heldByOthers,
    emitSeatHold,
    connected,
    rejectedSeat,
    clearRejectedSeat,
  };
}

export default useSocketSeats;
