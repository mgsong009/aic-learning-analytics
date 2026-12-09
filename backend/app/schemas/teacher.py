from pydantic import BaseModel
from typing import Optional, List


class TeacherAssignmentItem(BaseModel):
    id: int
    title: str
    course_code: Optional[str] = None
    due_date: Optional[str] = None
    submission_count: int
    analyzed_submission_count: int


class TeacherAssignmentList(BaseModel):
    assignments: List[TeacherAssignmentItem]


class FeedbackCreate(BaseModel):
    assignment_id: int
    student_id: int
    content: str


class FeedbackCreated(BaseModel):
    id: int
    created_at: str
