import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'pal_medium_master' })
export class PalMedium {
  @PrimaryColumn({ type: 'varchar', length: 100 })
  medium_code: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  medium_name: string;
}

@Entity({ name: 'pal_subject_master' })
export class PalSubject {
  @PrimaryColumn({ type: 'varchar', length: 100 })
  subject_code: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  subject_name: string;
}

@Entity({ name: 'pal_academic_year_master' })
@Index('uq_pal_academic_year_code', ['academic_year_code'], { unique: true })
export class AcademicYear {
  @PrimaryGeneratedColumn({ name: 'academic_year_id' })
  academic_year_id: number;

  @Column({ type: 'varchar', length: 20 })
  academic_year_code: string;

  @Column({ type: 'varchar', length: 100 })
  academic_year_name: string;

  @Column({ type: 'date', nullable: true })
  start_date: string | null;

  @Column({ type: 'date', nullable: true })
  end_date: string | null;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}

@Entity({ name: 'pal_program_master' })
@Index('uq_pal_program_id', ['pal_program_id'], { unique: true })
@Index(
  'uq_pal_program_business_key',
  ['academic_year_id', 'state_code', 'pal_program_name'],
  { unique: true },
)
export class PalProgram {
  @PrimaryGeneratedColumn({ name: 'pal_program_pk' })
  pal_program_pk: number;

  @Column({ type: 'varchar', length: 30 })
  pal_program_id: string;

  @Column({ type: 'integer' })
  academic_year_id: number;

  @ManyToOne(() => AcademicYear, { nullable: false })
  @JoinColumn({
    name: 'academic_year_id',
    referencedColumnName: 'academic_year_id',
  })
  academicYear: AcademicYear;

  @Column({ type: 'varchar', length: 2 })
  state_code: string;

  @Column({ type: 'varchar', length: 200 })
  pal_program_name: string;

  @Column({ type: 'varchar', length: 200 })
  pal_application_name: string;

  @Column({ type: 'varchar', length: 100 })
  pal_platform_medium: string;

  @Column({ type: 'text', array: true })
  pal_medium_of_instructions: string[];

  @Column({ type: 'varchar', length: 100 })
  integration_mechanism: string;

  @Column({ type: 'text' })
  technical_architecture: string;

  @Column({ type: 'boolean' })
  teacher_dashboard_availability: boolean;

  @Column({ type: 'varchar', length: 30, default: 'registered' })
  registration_status: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}

@Entity({ name: 'pal_program_grade' })
@Index('uq_pal_program_grade', ['pal_program_id', 'grade'], { unique: true })
export class PalProgramGrade {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 30 })
  pal_program_id: string;

  @ManyToOne(() => PalProgram, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'pal_program_id',
    referencedColumnName: 'pal_program_id',
  })
  program: PalProgram;

  @Column({ type: 'varchar', length: 20 })
  grade: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}

@Entity({ name: 'pal_program_subject' })
@Index('uq_pal_program_subject', ['pal_program_id', 'subject'], {
  unique: true,
})
export class PalProgramSubject {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 30 })
  pal_program_id: string;

  @ManyToOne(() => PalProgram, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'pal_program_id',
    referencedColumnName: 'pal_program_id',
  })
  program: PalProgram;

  @Column({ type: 'varchar', length: 100 })
  subject: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;
}

@Entity({ name: 'pal_enrolment_submission' })
@Index('uq_pal_enrolment_submission_reference', ['submission_reference'], {
  unique: true,
})
export class EnrolmentSubmission {
  @PrimaryGeneratedColumn({ name: 'enrolment_submission_id' })
  enrolment_submission_id: number;

  @Column({ type: 'varchar', length: 30 })
  pal_program_id: string;

  @ManyToOne(() => PalProgram, { nullable: false })
  @JoinColumn({
    name: 'pal_program_id',
    referencedColumnName: 'pal_program_id',
  })
  program: PalProgram;

  @Column({ type: 'varchar', length: 2 })
  state_code: string;

  @Column({ type: 'varchar', length: 100 })
  submission_reference: string;

  @Column({ type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
  submission_date: Date;

  @Column({ type: 'varchar', length: 20, default: 'accepted' })
  submission_status: string;

  @Column({ type: 'integer' })
  total_schools_received: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}

@Entity({ name: 'pal_teacher_enrolment' })
@Index('uq_pal_teacher_program_school', ['pal_program_id', 'udise_code'], {
  unique: true,
})
export class TeacherEnrolment {
  @PrimaryGeneratedColumn({ name: 'teacher_enrolment_id' })
  teacher_enrolment_id: number;

  @Column({ type: 'varchar', length: 30 })
  pal_program_id: string;

  @ManyToOne(() => PalProgram, { nullable: false })
  @JoinColumn({
    name: 'pal_program_id',
    referencedColumnName: 'pal_program_id',
  })
  program: PalProgram;

  @Column({ type: 'integer' })
  enrolment_submission_id: number;

  @ManyToOne(() => EnrolmentSubmission, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'enrolment_submission_id',
    referencedColumnName: 'enrolment_submission_id',
  })
  submission: EnrolmentSubmission;

  @Column({ type: 'varchar', length: 11 })
  udise_code: string;

  @Column({ type: 'integer' })
  total_pal_enrolled_teachers: number;

  @Column({ type: 'integer' })
  teacher_training_enrolled: number;

  @Column({ type: 'integer' })
  teacher_training_trained: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}

@Entity({ name: 'pal_student_enrolment' })
@Index(
  'uq_pal_student_program_fact',
  ['pal_program_id', 'udise_code', 'grade', 'subject', 'gender'],
  { unique: true },
)
export class StudentEnrolment {
  @PrimaryGeneratedColumn({ name: 'student_enrolment_id' })
  student_enrolment_id: number;

  @Column({ type: 'varchar', length: 30 })
  pal_program_id: string;

  @ManyToOne(() => PalProgram, { nullable: false })
  @JoinColumn({
    name: 'pal_program_id',
    referencedColumnName: 'pal_program_id',
  })
  program: PalProgram;

  @Column({ type: 'integer' })
  enrolment_submission_id: number;

  @ManyToOne(() => EnrolmentSubmission, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'enrolment_submission_id',
    referencedColumnName: 'enrolment_submission_id',
  })
  submission: EnrolmentSubmission;

  @Column({ type: 'varchar', length: 11 })
  udise_code: string;

  @Column({ type: 'varchar', length: 20 })
  grade: string;

  @Column({ type: 'varchar', length: 100 })
  subject: string;

  @Column({ type: 'varchar', length: 10 })
  gender: string;

  @Column({ type: 'integer' })
  student_count: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}

@Entity({ name: 'pal_assessment_fact' })
@Index(
  'uq_pal_assessment_program_fact',
  ['pal_program_id', 'udise_code', 'grade', 'subject', 'gender'],
  { unique: true },
)
export class AssessmentFact {
  @PrimaryGeneratedColumn({ name: 'assessment_fact_id' })
  assessment_fact_id: number;

  @Column({ type: 'varchar', length: 30 })
  pal_program_id: string;

  @ManyToOne(() => PalProgram, { nullable: false })
  @JoinColumn({
    name: 'pal_program_id',
    referencedColumnName: 'pal_program_id',
  })
  program: PalProgram;

  @Column({ type: 'varchar', length: 11 })
  udise_code: string;

  @Column({ type: 'varchar', length: 20 })
  grade: string;

  @Column({ type: 'varchar', length: 100 })
  subject: string;

  @Column({ type: 'varchar', length: 10 })
  gender: string;

  @Column({ type: 'integer' })
  assessed_student_count: number;

  @Column({ type: 'numeric', nullable: true })
  pre_assessment_score: number | null;

  @Column({ type: 'numeric', nullable: true })
  post_assessment_score: number | null;

  @Column({ type: 'numeric' })
  learning_improvement_percentage: number;

  @Column({ type: 'integer', nullable: true })
  time_usage_minutes: number | null;

  @Column({ type: 'date', nullable: true })
  pre_assessment_date: string | null;

  @Column({ type: 'date', nullable: true })
  post_assessment_date: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}

export const PAL_ENTITIES = [
  AcademicYear,
  PalMedium,
  PalSubject,
  PalProgram,
  PalProgramGrade,
  PalProgramSubject,
  EnrolmentSubmission,
  TeacherEnrolment,
  StudentEnrolment,
  AssessmentFact,
];
