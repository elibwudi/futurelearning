import React, { useState, useEffect, useMemo, useCallback } from 'react';
import ForceGraph from './ForceGraph';
import LearningPanel from './LearningPanel';
import { Course, User, UserProgress, NodeStatus, GraphNode } from '../types';
import { getUserProgress, saveUserProgress, saveCourse } from '../services/storageService';
import { Trophy, Flag, Zap, Target, Sparkles, Layout, ArrowLeft, ChevronRight } from 'lucide-react';

interface CourseLearnerProps {
  course: Course;
  currentUser: User;
  onExit: () => void;
}

const CourseLearner: React.FC<CourseLearnerProps> = ({ course, currentUser, onExit }) => {
  const [currentCourse, setCurrentCourse] = useState<Course>(course);
  const [userProgress, setUserProgress] = useState<UserProgress>({});
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    setCurrentCourse(course);
  }, [course]);
  const totalNodes = course.graphData.nodes.length;
  const masteredCount = Object.values(userProgress).filter((p) => p.status === NodeStatus.MASTERED).length;
  const progressPercent = totalNodes > 0 ? Math.round((masteredCount / totalNodes) * 100) : 0;

  const encouragement = useMemo(() => {
    if (progressPercent === 100)
      return {
        text: '完美通关！你不仅学完了知识，更战胜了自己！',
        icon: <Trophy size={14} className="text-yellow-500" />,
      };
    if (progressPercent >= 90)
      return {
        text: '最后的冲刺！顶峰的风景就在眼前！',
        icon: <Flag size={14} className="text-red-500" />,
      };
    if (progressPercent >= 75)
      return {
        text: '势如破竹！你的进步令人惊叹！',
        icon: <Zap size={14} className="text-purple-500" />,
      };
    if (progressPercent >= 50)
      return {
        text: '已经过半了！坚持就是胜利！',
        icon: <Target size={14} className="text-blue-500" />,
      };
    if (progressPercent >= 25)
      return {
        text: '渐入佳境，保持这个节奏！',
        icon: <Sparkles size={14} className="text-blue-400" />,
      };
    if (progressPercent > 0)
      return {
        text: '很好的开始，每一小步都算数！',
        icon: <Sparkles size={14} className="text-green-500" />,
      };
    return {
      text: '千里之行，始于足下。开启你的探索之旅吧！',
      icon: <Layout size={14} className="text-slate-400" />,
    };
  }, [progressPercent]);

  useEffect(() => {
    const load = async () => {
      const computedProgress = {
        ...(await getUserProgress(currentUser.id, course.id)),
      };
      let hasChanges = false;
      const targets = new Set(
        course.graphData.edges.map((e: any) => (typeof e.target == 'object' ? e.target.id : e.target)),
      );
      course.graphData.nodes.forEach((node) => {
        if (!computedProgress[node.id]) {
          const isRoot = !targets.has(node.id);
          computedProgress[node.id] = {
            status: isRoot ? NodeStatus.AVAILABLE : NodeStatus.LOCKED,
            attempts: 0,
          };
          hasChanges = true;
        }
      });
      if (hasChanges) {
        await saveUserProgress(currentUser.id, course.id, computedProgress);
      }
      setUserProgress(computedProgress);
    };
    load();
  }, [course, currentUser.id]);

  // 修正（2026-12-11）：原来在 setState 的更新函数里给外部变量赋值，再立即保存这个变量；
  // React 批量更新时更新函数尚未执行，保存的是旧状态，导致“学习中”等状态没有存进数据库。
  // 现在先同步算出新状态，再更新界面并保存；保存后用服务器合并结果同步其他设备的进度。
  // 移植自独立手机 App（2026-12-11）：页面回到前台时重新读取进度，
  // 在另一台设备上学过的知识点能及时显示（服务器已按知识点合并，不会把本机进度改回去）
  useEffect(() => {
    const onVisible = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const latest = await getUserProgress(currentUser.id, course.id);
        if (latest && typeof latest === 'object') setUserProgress((cur) => ({ ...cur, ...latest }));
      } catch (e) {
        /* 网络不可用时保持当前显示 */
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [course.id, currentUser.id]);

  const updateNodeStatus = useCallback(
    async (nodeId: string, newStatus: NodeStatus) => {
      const next: UserProgress = { ...userProgress };
      next[nodeId] = { ...(next[nodeId] || { status: NodeStatus.LOCKED, attempts: 0 }), status: newStatus };
      if (newStatus === NodeStatus.MASTERED) {
        course.graphData.edges
          .filter((e: any) => (typeof e.source == 'object' ? e.source.id : e.source) === nodeId)
          .forEach((edge: any) => {
            const targetId = typeof edge.target == 'object' ? edge.target.id : edge.target;
            const allDone = course.graphData.edges
              .filter((e: any) => (typeof e.target == 'object' ? e.target.id : e.target) === targetId)
              .every((prereq: any) => {
                const srcId = typeof prereq.source == 'object' ? prereq.source.id : prereq.source;
                return srcId === nodeId ? true : next[srcId]?.status === NodeStatus.MASTERED;
              });
            if (allDone && next[targetId] && next[targetId].status === NodeStatus.LOCKED) {
              next[targetId] = { ...next[targetId], status: NodeStatus.AVAILABLE };
            }
          });
      }
      setUserProgress(next);
      try {
        const merged = await saveUserProgress(currentUser.id, course.id, next);
        if (merged) setUserProgress((cur) => ({ ...cur, ...merged }));
      } catch (e) {
        console.error('保存学习进度失败', e);
      }
    },
    [course, currentUser.id, userProgress],
  );

  const handleNodeClick = (node: GraphNode) => {
    const status = userProgress[node.id]?.status;
    if (status === NodeStatus.LOCKED) return;
    if (status === NodeStatus.AVAILABLE) {
      updateNodeStatus(node.id, NodeStatus.LEARNING);
    }
    setSelectedNode(node);
  };

  const handleLearningComplete = async (success: boolean) => {
    if (!selectedNode) return;
    if (success) {
      await updateNodeStatus(selectedNode.id, NodeStatus.MASTERED);
      setSelectedNode(null);
    } else {
      await updateNodeStatus(selectedNode.id, NodeStatus.REMEDIATION);
    }
  };

  const handleNodeUpdate = async (updatedNode: GraphNode) => {
    const newNodes = currentCourse.graphData.nodes.map((n) => (n.id === updatedNode.id ? updatedNode : n));
    const newCourse = {
      ...currentCourse,
      graphData: {
        ...currentCourse.graphData,
        nodes: newNodes,
      },
    };
    setCurrentCourse(newCourse);
    setSelectedNode(updatedNode);
    try {
      await saveCourse(newCourse, currentUser.id, currentUser.role);
    } catch (e: any) {
      console.error('Failed to save node update', e);
      alert('保存更新失败');
    }
  };

  return (
    <div className="h-screen flex flex-col bg-slate-50 overflow-hidden">
      <header className="h-20 bg-white border-b border-slate-200 px-6 flex items-center justify-between shadow-sm z-10 shrink-0">
        <div className="flex items-center gap-4 max-md:gap-2 max-md:min-w-0 max-md:flex-1">
          <button onClick={onExit} className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-500">
            <ArrowLeft size={20} />
          </button>
          {/* 手机上课程名单行省略，不再竖着折成多行（2026-12-11） */}
          <div className="flex flex-col max-md:min-w-0">
            <h1 className="font-bold text-lg text-slate-800 flex items-center gap-2 max-md:block max-md:truncate max-md:text-base">
              {currentCourse.title}
              {progressPercent === 100 && <Trophy size={18} className="text-yellow-500 animate-bounce" />}
            </h1>
            <span className="text-xs text-slate-400 flex items-center gap-1">
              <div className="w-2 h-2 rounded-full bg-green-500" />
              {'正在学习: '}
              {currentUser.name}
            </span>
          </div>
        </div>
        <div className="flex flex-col items-end min-w-[240px]">
          <div className="flex items-end gap-2 mb-1">
            <span className="text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-green-500 leading-none">
              {progressPercent}%
            </span>
            <span className="text-xs text-slate-400 font-medium mb-1">
              ({masteredCount}
              {' / '}
              {totalNodes}
              {' 知识点)'}
            </span>
          </div>
          <div className="w-full flex items-center gap-3">
            <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden shadow-inner relative">
              <div
                className="h-full bg-gradient-to-r from-blue-500 to-green-500 rounded-full transition-all duration-1000 ease-out relative overflow-hidden"
                style={{
                  width: `${progressPercent}%`,
                }}
              >
                <div className="absolute inset-0 bg-white/20 w-full h-full animate-[shimmer_2s_infinite]" />
              </div>
            </div>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] font-medium text-slate-500 animate-in fade-in slide-in-from-right-4 duration-700">
            {encouragement.icon}
            <span>{encouragement.text}</span>
          </div>
        </div>
      </header>
      <div className="flex-1 flex overflow-hidden">
        <div
          className={`${selectedNode ? 'w-1/2' : 'w-full'} transition-all duration-500 relative bg-slate-100/50 p-4`}
        >
          <ForceGraph
            nodes={currentCourse.graphData.nodes}
            edges={currentCourse.graphData.edges}
            progress={userProgress}
            onNodeClick={handleNodeClick}
            width={800}
            height={600}
          />
          {!selectedNode && (
            <div className="absolute top-8 left-1/2 -translate-x-1/2 bg-white/80 backdrop-blur px-6 py-3 rounded-full shadow-sm border border-slate-200 text-slate-600 pointer-events-none animate-bounce max-md:top-3 max-md:px-3 max-md:py-1.5 max-md:text-xs max-md:whitespace-nowrap">
              {'点击 '}
              <span className="text-blue-600 font-bold">蓝色</span>
              {' 节点开始学习'}
            </div>
          )}
        </div>
        {selectedNode && (
          <div className="w-1/2 border-l border-slate-200 bg-white h-full relative shadow-xl z-20">
            <div className="absolute top-4 -left-4 z-30">
              <button
                onClick={() => setSelectedNode(null)}
                className="p-2 bg-white border border-slate-200 rounded-full shadow-md text-slate-500 hover:text-blue-600 transition-transform hover:scale-110"
                title="关闭面板"
              >
                <ChevronRight size={20} />
              </button>
            </div>
            <div className="h-full p-6">
              <LearningPanel
                courseId={currentCourse.id}
                node={selectedNode}
                status={userProgress[selectedNode.id]?.status || NodeStatus.AVAILABLE}
                rawText={currentCourse.rawText}
                onComplete={handleLearningComplete}
                onOpenSettings={() => setShowSettings(true)}
                onNodeUpdate={handleNodeUpdate}
                canEdit={!!currentCourse.hasPermission}
                currentUser={currentUser}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CourseLearner;
