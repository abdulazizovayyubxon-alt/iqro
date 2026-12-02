import React, { createContext, useState, useEffect, useContext, useCallback } from 'react';
import { db } from '../firebase';
import { AuthContext } from './AuthContext';
import { ToastContext } from './ToastContext';
import { TOPICS } from '../data/mockData';
import { AnalyticsEvents } from '../services/analytics';
import {
  collection,
  addDoc, deleteDoc, updateDoc, doc
} from 'firebase/firestore';

export const ObjectionContext = createContext();

export const useObjections = () => useContext(ObjectionContext);

function buildObjectionKey(q) {
  if (!q) return null;
  if (typeof q === 'string') return `q:${q.trim().slice(0, 120)}`;
  const qid = q.id ?? q.questionId;
  if (qid !== undefined && qid !== null && qid !== '') return `id:${qid}`;
  if (q.qHash) return `h:${q.qHash}`;
  const txt = String(q.q || q.question || '').trim();
  return txt ? `q:${txt.slice(0, 120)}` : null;
}

export const ObjectionProvider = ({ children }) => {
  const { user, userDoc } = useContext(AuthContext);
  const { showToast } = useContext(ToastContext);
  const [objections, setObjections] = useState([]);
  const [reportedKeys, setReportedKeys] = useState(() => new Set());

  const uid = user?.uid || null;

  useEffect(() => {
    setReportedKeys(new Set());
    if (!uid) {
      setObjections([]);
    }
  }, [uid]);

  const hasReported = useCallback((questionObj) => {
    const key = buildObjectionKey(questionObj);
    return key ? reportedKeys.has(key) : false;
  }, [reportedKeys]);

  const addObjection = async (topicId, category, questionObj, note, reason = 'other', extra = {}) => {
    if (!user || !questionObj) return false;

    const qKey = buildObjectionKey(questionObj);
    if (qKey && reportedKeys.has(qKey)) {
      return 'duplicate';
    }

    const rawTopicId = (typeof topicId === 'number' && topicId >= 0)
      ? topicId
      : (typeof questionObj?.topicId === 'number' ? questionObj.topicId : -1);
    const topic = TOPICS.find(t => t.id === rawTopicId);
    const topicName = topic ? topic.name : (questionObj?.topic || 'Aralash');

    const qText = typeof questionObj === 'string'
      ? questionObj
      : (questionObj?.q || questionObj?.question || '');
    const opts = Array.isArray(questionObj?.opts)
      ? questionObj.opts
      : (Array.isArray(questionObj?.options) ? questionObj.options : []);
    const correctText = (typeof questionObj?.correct === 'number' && opts[questionObj.correct] !== undefined)
      ? opts[questionObj.correct]
      : (typeof questionObj?.correct === 'string' ? questionObj.correct : null);
    const selectedAnswer = (typeof extra?.userAnswer === 'number' && opts[extra.userAnswer] !== undefined)
      ? opts[extra.userAnswer]
      : (typeof extra?.userAnswer === 'string' ? extra.userAnswer : null);

    const cleanNote = String(note || '').trim();
    const finalNote = cleanNote || (reason === 'image' ? "Rasm ko'rinmayapti" : reason);

    const rawEmail = user.email || userDoc?.email || '';
    const phoneFromEmail = /^(\d{9,15})@iqro\.uz$/i.exec(rawEmail)?.[1] || null;
    const resolvedPhone = userDoc?.phone || userDoc?.phoneNumber || phoneFromEmail || null;

    const newObjection = {
      id: Date.now(),
      uid: user.uid,
      userEmail: rawEmail,
      userName: user.displayName || userDoc?.displayName || '',
      userShortId: user.shortId || userDoc?.shortId || null,
      userPhone: resolvedPhone,
      topic: topicName,
      topicId: rawTopicId,
      category: category || questionObj?.category || '',
      questionId: questionObj?.id ?? questionObj?.questionId ?? null,
      question: qText,
      options: opts,
      correct: correctText,
      selectedAnswer,
      pageSource: extra?.source || null,
      image: questionObj?.image || questionObj?.imageUrl || null,
      note: finalNote,
      reason,
      status: 'new',
      date: new Date().toLocaleString(),
      solved: false,
      timestamp: new Date(),
    };

    try {
      await addDoc(collection(db, 'objections'), { ...newObjection, timestamp: new Date() });
      if (qKey) {
        setReportedKeys(prev => {
          const next = new Set(prev);
          next.add(qKey);
          return next;
        });
      }
      AnalyticsEvents.objectionSubmit(newObjection.topic);
      return true;
    } catch (err) {
      console.error('Firebase write error:', err);
      showToast?.("E'tiroz yuborilmadi. Internet aloqasini tekshiring.", 'error');
      return false;
    }
  };

  const clearObjections = async () => {
    setObjections([]);
  };

  const solveObjection = async (fbId) => {
    if (!fbId) return;
    try {
      await updateDoc(doc(db, 'objections', fbId), { solved: true });
      showToast('Savol tuzatilgan deb belgilandi! ✅');
    } catch (err) { console.error(err); }
  };

  const deleteObjection = async (fbId) => {
    if (!fbId) return;
    try {
      await deleteDoc(doc(db, 'objections', fbId));
      showToast("E'tiroz o'chirildi", 'info');
    } catch (err) { console.error(err); }
  };

  const importObjections = (newObjections) => {
    if (!Array.isArray(newObjections)) return;
    newObjections.forEach(obj => {
      addDoc(collection(db, 'objections'), { ...obj, fbId: undefined, timestamp: new Date() }).catch(console.error);
    });
  };

  const updateObjectionNote = async (fbId, newNote) => {
    if (!fbId || !newNote.trim()) return;
    try {
      await updateDoc(doc(db, 'objections', fbId), { note: newNote.trim() });
      showToast("E'tiroz yangilandi ✏️", 'success');
    } catch (err) { console.error(err); }
  };

  return (
    <ObjectionContext.Provider value={{
      objections,
      addObjection,
      hasReported,
      clearObjections,
      solveObjection,
      deleteObjection,
      importObjections,
      updateObjectionNote,
    }}>
      {children}
    </ObjectionContext.Provider>
  );
};
