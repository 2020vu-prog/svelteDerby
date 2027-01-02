<script>
    import { Card, CardBody } from "#src/ui/index.js";

    // A centered card for a form. Forms inside can use these classes:
    //   form-option  a bordered label holding a checkbox and its text
    //   form-submit  wraps the main button to fill the card's width
    export let title;
</script>

<Card class="form-card mx-auto mt-2 shadow-sm">
    <CardBody>
        <h4 class="mb-3">{title}</h4>
        <slot />
    </CardBody>
</Card>

<style>
    :global(.form-card) {
        max-width: 32rem;
    }
    :global(.form-card input.form-control) {
        margin: 0.25rem 0 0;
    }
    :global(.form-card input.form-control:disabled) {
        color: #6c757d;
    }
    :global(.form-card .form-option) {
        align-items: center;
        border: 1px solid #dee2e6;
        border-radius: 4px;
        cursor: pointer;
        display: flex;
        gap: 0.75rem;
        margin: 0;
        padding: 0.5rem 0.75rem;
    }
    :global(.form-card .form-option input) {
        flex: none;
        height: 1.25rem;
        margin: 0;
        width: 1.25rem;
    }
    :global(.form-card .form-submit button) {
        margin: 0;
        padding: 0.6rem;
        width: 100%;
    }
</style>
