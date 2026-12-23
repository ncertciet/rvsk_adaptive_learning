# PAL database relationship diagram

This diagram reflects the PAL migrations for the `rvsk_adaptive_learning` schema, programme-level enrolment, single-table assessments, and programme medium array storage. Open this file in a Markdown preview that supports Mermaid to render the diagram.

## Entity-relationship diagram

```mermaid
erDiagram
    pal_academic_year_master ||..o{ pal_program_master : contains
    pal_platform_medium_master ||..o{ pal_program_master : classifies
    pal_program_master ||..o{ pal_program_grade : covers
    pal_program_master ||..o{ pal_program_subject : covers
    pal_program_master ||..o{ pal_enrolment_reference : reserves
    pal_program_master ||..o{ pal_enrolment_submission : receives
    pal_program_master ||..o{ pal_teacher_enrolment : tracks
    pal_program_master ||..o{ pal_student_enrolment : tracks
    pal_enrolment_submission ||..o{ pal_teacher_enrolment : "last supplied"
    pal_enrolment_submission ||..o{ pal_student_enrolment : "last supplied"
    pal_program_master ||..o{ pal_assessment_fact : tracks

    pal_platform_medium_master {
        smallint platform_medium_code PK
        varchar platform_medium_name UK
    }

    pal_academic_year_master {
        integer academic_year_id PK
        varchar academic_year_code UK
        varchar academic_year_name
        date start_date
        date end_date
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    pal_program_master {
        integer pal_program_pk PK
        varchar pal_program_id UK
        integer academic_year_id FK
        varchar state_code
        varchar pal_program_name
        varchar pal_application_name
        varchar pal_platform_medium FK
        text_array pal_medium_of_instructions
        varchar integration_mechanism
        text technical_architecture
        boolean teacher_dashboard_availability
        varchar registration_status
        timestamptz created_at
        timestamptz updated_at
    }

    pal_program_grade {
        integer id PK
        varchar pal_program_id FK
        varchar grade
        timestamptz created_at
    }

    pal_program_subject {
        integer id PK
        varchar pal_program_id FK
        varchar subject
        timestamptz created_at
    }

    pal_enrolment_submission {
        integer enrolment_submission_id PK
        varchar pal_program_id FK
        varchar state_code
        varchar submission_reference UK
        timestamptz submission_date
        varchar submission_status
        integer total_schools_received
        timestamptz created_at
        timestamptz updated_at
    }

    pal_enrolment_reference {
        varchar submission_reference PK
        varchar pal_program_id FK
    }

    pal_teacher_enrolment {
        integer teacher_enrolment_id PK
        varchar pal_program_id FK
        integer enrolment_submission_id FK
        varchar udise_code
        integer total_pal_enrolled_teachers
        integer teacher_training_enrolled
        integer teacher_training_trained
        timestamptz created_at
        timestamptz updated_at
    }

    pal_student_enrolment {
        integer student_enrolment_id PK
        varchar pal_program_id FK
        integer enrolment_submission_id FK
        varchar udise_code
        varchar grade
        varchar subject
        varchar gender
        integer student_count
        timestamptz created_at
        timestamptz updated_at
    }

    pal_assessment_fact {
        integer assessment_fact_id PK
        varchar pal_program_id FK
        varchar udise_code
        varchar grade
        varchar subject
        varchar gender
        integer pre_assessed_student_count
        integer post_assessed_student_count
        numeric pre_assessment_score
        numeric post_assessment_score
        numeric learning_improvement_percentage
        integer time_usage_minutes
        date pre_assessment_date
        date post_assessment_date
        timestamptz created_at
        timestamptz updated_at
    }
```

`PK` = primary key, `FK` = foreign key, `UK` = single-column unique key. Each line shows that a child row has exactly one parent, while a parent can have zero or more child rows. Programme foreign keys reference `pal_program_master.pal_program_id` (the unique business ID), not `pal_program_pk` (the primary key).

## Composite unique keys

| Table | Unique column combination |
|---|---|
| `pal_program_master` | `academic_year_id`, `state_code`, `pal_program_name` |
| `pal_program_grade` | `pal_program_id`, `grade` |
| `pal_program_subject` | `pal_program_id`, `subject` |
| `pal_teacher_enrolment` | `pal_program_id`, `udise_code` |
| `pal_student_enrolment` | `pal_program_id`, `udise_code`, `grade`, `subject`, `gender` |
| `pal_assessment_fact` | `pal_program_id`, `udise_code`, `grade`, `subject`, `gender` |

## How enrolments and assessments relate

- **Nullable teacher fields:** `teacher_training_enrolled` and `teacher_training_trained` allow `NULL`; the database check applies `trained <= enrolled <= total` to the values present.
- **Platform medium:** `pal_platform_medium_master` holds `1 = Mobile`, `2 = Web`, `3 = Both`. The API receives the code; `pal_program_master.pal_platform_medium` stores the name and references `platform_medium_name`.
- **Nullable assessment fields:** every `pal_assessment_fact` value column except the key columns allows `NULL` (the API still requires `time_usage_minutes`; the column stays nullable for rows saved before that rule): `pre_assessed_student_count`, `post_assessed_student_count`, `pre_assessment_score`, `post_assessment_score`, `learning_improvement_percentage`, `time_usage_minutes`, `pre_assessment_date`, and `post_assessment_date`. Omitted, null, or blank API values clear those fields on matching records. Supplied values remain validated.
- **Programme mediums** are master codes stored in `pal_program_master.pal_medium_of_instructions` as a PostgreSQL `text[]`; the API validates each code against the active rows of `rvsk_masters.medium_master` (schema from `MASTER_SCHEMA`), and there is no foreign key.
- **Subjects** in programme coverage, student enrolment, and assessment are codes from `rvsk_masters.subject_master`. Programme registration checks them against the active master rows; enrolment and assessment subjects must be covered by the programme. There are no database foreign keys to the shared master schema.
- **Reference reservations** are assigned to a programme when enrolment is queued and remain reserved even if processing fails; existing submission references are backfilled during migration.
- **Enrolment stores current counts.** Matching keys update in place; new keys are inserted, and omitted keys remain unchanged. Each teacher or student row references the last enrolment submission that supplied it.
- **Assessments store current values in one table.** Matching keys update in place; new keys are inserted, and omitted keys remain unchanged. There is no assessment submission reference, separate submission table, or submission metadata history. The programme determines the state and academic year. Assessments do not require matching student enrolment.
- **Queue data** is stored in the shared pg-boss schema (`PGBOSS_SCHEMA`, default `pgboss`), with no business-table foreign keys. Jobs contain the request payload and are processed in batches; see [database setup](../README.md#database-setup).
- `pal_migrations` is TypeORM bookkeeping with no business relationships. `pal_program_id_seq` is a standalone sequence used to generate programme IDs. Neither is included in the diagram.
