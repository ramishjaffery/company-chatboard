import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  initializeApp,
  getApps,
} from "firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
} from "firebase/firestore";
import {
  getDatabase,
  onDisconnect,
  ref as dbRef,
  serverTimestamp as rtdbServerTimestamp,
  set,
  onValue,
} from "firebase/database";

/**
 * COMPANY CHATBOARD (DIRECT ONLINE)
 *
 * What you get:
 * - Email/password login (register + login)
 * - Realtime messages (Firestore)
 * - Company room support (simple “channels”)
 * - Online users (Realtime Database presence)
 * - Delete your own messages (basic moderation)
 *
 * Setup (Firebase):
 * 1) Create Firebase project
 * 2) Enable Authentication -> Email/Password
 * 3) Create Firestore Database
 * 4) Create Realtime Database (for presence)
 * 5) Add a Web App and paste firebaseConfig below
 *
 * Firestore collections:
 * - messages: { roomId, text, uid, name, createdAt }
 * - rooms: optional, you can just type a room name
 *
 * Notes:
 * - This is a single-file drop-in component.
 * - For production, you MUST add Firebase Security Rules (examples at bottom).
 */

// --------------- 1) PASTE YOUR FIREBASE CONFIG HERE -----------------
const firebaseConfig = {
  apiKey: "PASTE_ME",
  authDomain: "PASTE_ME",
  projectId: "PASTE_ME",
  storageBucket: "PASTE_ME",
  messagingSenderId: "PASTE_ME",
  appId: "PASTE_ME",
  databaseURL: "PASTE_ME", // Realtime DB URL (looks like https://xxxx-default-rtdb.asia-southeast1.firebasedatabase.app)
};

function cx(...classes) {
  return classes.filter(Boolean).join(" ");
}

export default function CompanyChatboard() {
  const app = useMemo(() => {
    if (!getApps().length) return initializeApp(firebaseConfig);
    return getApps()[0];
  }, []);

  const auth = useMemo(() => getAuth(app), [app]);
  const db = useMemo(() => getFirestore(app), [app]);
  const rtdb = useMemo(() => getDatabase(app), [app]);

  const [authUser, setAuthUser] = useState(null);
  const [mode, setMode] = useState("login"); // login | register
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");

  const [roomId, setRoomId] = useState("general");
  const [roomDraft, setRoomDraft] = useState("general");

  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState("");

  const [onlineUsers, setOnlineUsers] = useState([]);

  const listRef = useRef(null);

  // ---------- AUTH STATE ----------
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setAuthUser(u || null);
      setError("");
    });
    return () => unsub();
  }, [auth]);

  // ---------- PRESENCE (Realtime Database) ----------
  useEffect(() => {
    if (!authUser) return;

    const uid = authUser.uid;
    const presencePath = `presence/${uid}`;
    const userPresenceRef = dbRef(rtdb, presencePath);

    // Mark online
    set(userPresenceRef, {
      uid,
      name: authUser.displayName || authUser.email || "User",
      online: true,
      lastSeen: rtdbServerTimestamp(),
    });

    // Ensure offline on disconnect
    onDisconnect(userPresenceRef).set({
      uid,
      name: authUser.displayName || authUser.email || "User",
      online: false,
      lastSeen: rtdbServerTimestamp(),
    });

    // Listen to presence list
    const allPresenceRef = dbRef(rtdb, "presence");
    const unsub = onValue(allPresenceRef, (snap) => {
      const val = snap.val() || {};
      const list = Object.values(val)
        .filter((x) => x && x.online)
        .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      setOnlineUsers(list);
    });

    return () => unsub();
  }, [authUser, rtdb]);

  // ---------- MESSAGES (Firestore realtime) ----------
  useEffect(() => {
    if (!authUser) return;

    const q = query(
      collection(db, "messages"),
      where("roomId", "==", roomId),
      orderBy("createdAt", "desc"),
      limit(200)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = [];
        snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
        // reverse so newest at bottom
        setMessages(rows.reverse());

        // auto-scroll
        requestAnimationFrame(() => {
          if (listRef.current) {
            listRef.current.scrollTop = listRef.current.scrollHeight;
          }
        });
      },
      (e) => setError(e.message || "Failed to load messages")
    );

    return () => unsub();
  }, [authUser, db, roomId]);

  async function handleAuth(e) {
    e.preventDefault();
    setError("");

    try {
      if (mode === "register") {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: displayName.trim() });
        }
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
    } catch (err) {
      setError(err?.message || "Auth error");
    }
  }

  async function sendMessage(e) {
    e.preventDefault();
    if (!authUser) return;

    const text = newMessage.trim();
    if (!text) return;

    setNewMessage("");

    try {
      await addDoc(collection(db, "messages"), {
        roomId,
        text,
        uid: authUser.uid,
        name: authUser.displayName || authUser.email || "User",
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      setError(err?.message || "Failed to send message");
    }
  }

  async function removeMessage(msgId) {
    if (!authUser) return;
    try {
      await deleteDoc(doc(db, "messages", msgId));
    } catch (err) {
      setError(err?.message || "Failed to delete message");
    }
  }

  async function logout() {
    try {
      if (authUser) {
        // mark offline
        const uid = authUser.uid;
        await set(dbRef(rtdb, `presence/${uid}`), {
          uid,
          name: authUser.displayName || authUser.email || "User",
          online: false,
          lastSeen: rtdbServerTimestamp(),
        });
      }
      await signOut(auth);
    } catch (err) {
      setError(err?.message || "Logout failed");
    }
  }

  const meName = authUser?.displayName || authUser?.email || "";

  return (
    <div className="min-h-screen w-full bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-6xl px-4 py-6">
        <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Company Chatboard</h1>
            <p className="text-sm text-zinc-400">
              Realtime team chat • Rooms • Online users
            </p>
          </div>

          {authUser ? (
            <div className="flex items-center gap-2">
              <div className="rounded-xl bg-zinc-900 px-3 py-2 text-sm">
                Signed in as <span className="font-medium">{meName}</span>
              </div>
              <button
                onClick={logout}
                className="rounded-xl bg-zinc-800 px-3 py-2 text-sm hover:bg-zinc-700"
              >
                Logout
              </button>
            </div>
          ) : null}
        </header>

        {error ? (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            {error}
          </div>
        ) : null}

        {!authUser ? (
          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 shadow">
              <h2 className="text-lg font-semibold">
                {mode === "login" ? "Login" : "Create account"}
              </h2>
              <p className="mt-1 text-sm text-zinc-400">
                Use email/password (quick setup). Later you can switch to Google SSO.
              </p>

              <form onSubmit={handleAuth} className="mt-4 space-y-3">
                {mode === "register" ? (
                  <div>
                    <label className="text-sm text-zinc-300">Display name</label>
                    <input
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g., Aizel / Tariq"
                      className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 outline-none focus:border-zinc-600"
                    />
                  </div>
                ) : null}

                <div>
                  <label className="text-sm text-zinc-300">Email</label>
                  <input
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    type="email"
                    placeholder="name@company.com"
                    className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 outline-none focus:border-zinc-600"
                    required
                  />
                </div>
                <div>
                  <label className="text-sm text-zinc-300">Password</label>
                  <input
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    type="password"
                    placeholder="••••••••"
                    className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 outline-none focus:border-zinc-600"
                    required
                  />
                </div>

                <button className="w-full rounded-xl bg-white px-3 py-2 text-sm font-medium text-zinc-950 hover:opacity-90">
                  {mode === "login" ? "Login" : "Register"}
                </button>

                <button
                  type="button"
                  onClick={() => setMode(mode === "login" ? "register" : "login")}
                  className="w-full rounded-xl bg-zinc-800 px-3 py-2 text-sm hover:bg-zinc-700"
                >
                  {mode === "login" ? "Need an account? Register" : "Have an account? Login"}
                </button>
              </form>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 shadow">
              <h2 className="text-lg font-semibold">Deploy it online (fast)</h2>
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-zinc-300">
                <li>Create a Firebase project + enable Auth/Firestore/Realtime DB.</li>
                <li>Paste the firebaseConfig at the top of this file.</li>
                <li>Drop this component into a Next.js or Vite React app.</li>
                <li>Deploy to Vercel / Netlify (1 click once your repo is connected).</li>
              </ol>

              <div className="mt-4 rounded-xl bg-zinc-950 p-4 text-xs text-zinc-300">
                Tip: Make a “general” room + 3 rooms like “sales”, “ops”, “support”.
                Then share one URL to your team.
              </div>

              <div className="mt-4 text-sm text-zinc-400">
                Want file sharing + Drive picker next? You can add Firebase Storage or Google Drive
                Picker on top of this.
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-8 grid gap-6 lg:grid-cols-4">
            {/* Sidebar */}
            <aside className="lg:col-span-1">
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 shadow">
                <div className="text-sm font-semibold">Room</div>
                <div className="mt-2 flex gap-2">
                  <input
                    value={roomDraft}
                    onChange={(e) => setRoomDraft(e.target.value)}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-zinc-600"
                    placeholder="general"
                  />
                  <button
                    onClick={() => {
                      const next = roomDraft.trim() || "general";
                      setRoomId(next);
                      setRoomDraft(next);
                    }}
                    className="rounded-xl bg-white px-3 py-2 text-sm font-medium text-zinc-950 hover:opacity-90"
                  >
                    Go
                  </button>
                </div>
                <div className="mt-2 text-xs text-zinc-400">
                  Current: <span className="font-medium text-zinc-200">{roomId}</span>
                </div>
              </div>

              <div className="mt-4 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 shadow">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-semibold">Online</div>
                  <div className="text-xs text-zinc-400">{onlineUsers.length}</div>
                </div>
                <div className="mt-3 space-y-2">
                  {onlineUsers.map((u) => (
                    <div
                      key={u.uid}
                      className="flex items-center justify-between rounded-xl bg-zinc-950 px-3 py-2"
                    >
                      <div className="text-sm">{u.name || "User"}</div>
                      <div className="h-2 w-2 rounded-full bg-emerald-400" />
                    </div>
                  ))}
                  {!onlineUsers.length ? (
                    <div className="text-sm text-zinc-400">No one online yet.</div>
                  ) : null}
                </div>
              </div>
            </aside>

            {/* Chat */}
            <main className="lg:col-span-3">
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 shadow">
                <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold">#{roomId}</div>
                    <div className="text-xs text-zinc-400">Realtime messages (last 200)</div>
                  </div>
                </div>

                <div
                  ref={listRef}
                  className="max-h-[60vh] overflow-y-auto px-4 py-4"
                >
                  {messages.length === 0 ? (
                    <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-sm text-zinc-400">
                      No messages yet. Send the first one.
                    </div>
                  ) : null}

                  <div className="space-y-3">
                    {messages.map((m) => {
                      const mine = m.uid === authUser.uid;
                      return (
                        <div
                          key={m.id}
                          className={cx(
                            "flex",
                            mine ? "justify-end" : "justify-start"
                          )}
                        >
                          <div
                            className={cx(
                              "max-w-[85%] rounded-2xl border px-4 py-3",
                              mine
                                ? "border-white/10 bg-white text-zinc-950"
                                : "border-zinc-800 bg-zinc-950 text-zinc-100"
                            )}
                          >
                            <div className={cx("flex items-start justify-between gap-3")}> 
                              <div>
                                <div
                                  className={cx(
                                    "text-xs",
                                    mine ? "text-zinc-700" : "text-zinc-400"
                                  )}
                                >
                                  {m.name || "User"}
                                </div>
                                <div className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">
                                  {m.text}
                                </div>
                              </div>

                              {mine ? (
                                <button
                                  onClick={() => removeMessage(m.id)}
                                  className={cx(
                                    "text-xs underline opacity-70 hover:opacity-100",
                                    mine ? "text-zinc-700" : "text-zinc-400"
                                  )}
                                  title="Delete"
                                >
                                  Delete
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <form
                  onSubmit={sendMessage}
                  className="flex gap-2 border-t border-zinc-800 p-3"
                >
                  <input
                    value={newMessage}
                    onChange={(e) => setNewMessage(e.target.value)}
                    placeholder={`Message #${roomId}`}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-zinc-600"
                  />
                  <button className="rounded-xl bg-white px-4 py-2 text-sm font-medium text-zinc-950 hover:opacity-90">
                    Send
                  </button>
                </form>
              </div>

              <div className="mt-4 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 text-xs text-zinc-400">
                <div className="font-medium text-zinc-300">Minimum Security Rules (copy into Firebase console)</div>
                <pre className="mt-2 overflow-x-auto rounded-xl bg-zinc-950 p-3 text-[11px] leading-relaxed">
{`// Firestore rules (VERY IMPORTANT)
// Allow only authenticated users; allow deleting only own messages.
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /messages/{docId} {
      allow read: if request.auth != null;
      allow create: if request.auth != null
        && request.resource.data.uid == request.auth.uid
        && request.resource.data.text is string
        && request.resource.data.text.size() <= 2000;
      allow delete: if request.auth != null
        && resource.data.uid == request.auth.uid;
      allow update: if false; // keep it simple
    }
  }
}

// Realtime DB rules (presence)
{
  "rules": {
    "presence": {
      "$uid": {
        ".read": "auth != null",
        ".write": "auth != null && auth.uid === $uid"
      }
    }
  }
}
`}
                </pre>
              </div>
            </main>
          </div>
        )}
      </div>
    </div>
  );
}
