export function getUserDepartmentIds(user) {
  return user.department_ids || user.departments?.map((department) => department.department_id) || [];
}

/**
 * Вычисляет руководителя (директора или начальника отдела) и список подчинённых
 * (прямых участников и руководителей прямых дочерних отделов) для компании или отдела.
 */
export function getDepartmentGroups(departmentId, departments, users, directorUserId = null) {
  const usersById = new Map(users.map((user) => [user.user_id, user]));

  if (!departmentId) {
    const leader = directorUserId ? usersById.get(directorUserId) || null : null;
    const employees = users.filter((user) => user.user_id !== leader?.user_id);
    return {
      department: null,
      leader,
      leaderLabel: "Директор",
      employees,
      childHeadDepartments: new Map(),
      allMembers: leader ? [leader, ...employees] : employees,
    };
  }

  const department = departments.find((item) => item.department_id === departmentId) || null;
  const leader = department?.head_user_id ? usersById.get(department.head_user_id) || null : null;
  const childHeadDepartments = new Map();

  for (const child of departments) {
    if (child.parent_id !== departmentId || !child.head_user_id || !usersById.has(child.head_user_id)) continue;
    const list = childHeadDepartments.get(child.head_user_id) || [];
    list.push(child.name);
    childHeadDepartments.set(child.head_user_id, list);
  }

  const employees = users.filter((user) => (
    user.user_id !== leader?.user_id
    && (getUserDepartmentIds(user).includes(departmentId) || childHeadDepartments.has(user.user_id))
  ));

  return {
    department,
    leader,
    leaderLabel: "Руководитель",
    employees,
    childHeadDepartments,
    allMembers: leader ? [leader, ...employees] : employees,
  };
}
