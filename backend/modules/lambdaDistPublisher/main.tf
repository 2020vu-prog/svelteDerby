variable "DeployEnvironment" {}
variable "DistDbArn" {}
variable "DistDbStreamArn" {}
variable "AwsRegion" {}
variable "ManagedRolePermissionsBoundaryArn" {}

locals {
  tags = {
    Environment = var.DeployEnvironment
    CreatedBy   = "terraform ${basename(path.cwd)}"
  }
  distDdbList  = split("/", var.DistDbArn)
  DistDbTable  = element(local.distDdbList, length(local.distDdbList) - 1)
  accountId    = data.aws_caller_identity.current.account_id
  IotTopicArn  = "arn:aws:iot:${var.AwsRegion}:${local.accountId}:topic/derby/*/dist"
  IotClientArn = "arn:aws:iot:${var.AwsRegion}:${local.accountId}:client/*"

  zipFile = "${path.module}/src/package.zip"
}

data "aws_caller_identity" "current" {}

data "aws_iot_endpoint" "mqtt" {
  endpoint_type = "iot:Data-ATS"
}

resource "null_resource" "install_npm_deps" {
  provisioner "local-exec" {
    command     = "npm install"
    working_dir = "${path.module}/src/"
  }
}

data "aws_iam_policy_document" "policy" {
  statement {
    sid    = ""
    effect = "Allow"

    principals {
      identifiers = [
        "lambda.amazonaws.com",
      ]
      type = "Service"
    }

    actions = ["sts:AssumeRole"]
  }
}

resource "aws_iam_role" "iam_for_lambda_dist_publisher" {
  name_prefix          = "iam_for_lambda_dist_publisher_"
  permissions_boundary = var.ManagedRolePermissionsBoundaryArn
  assume_role_policy   = data.aws_iam_policy_document.policy.json
  tags                 = local.tags
}

resource "aws_cloudwatch_log_group" "distPublisherLogRetention" {
  name              = "/aws/lambda/distPublisher"
  retention_in_days = 90
}

# Failed publishes whose retries are exhausted land here, so a lost live
# message is visible. Clients recover by replay; this is for visibility only.
resource "aws_sqs_queue" "failed_publishes" {
  name_prefix               = "distPublisherFailed"
  message_retention_seconds = 1209600
  tags                      = local.tags
}

resource "aws_lambda_function" "lambda" {
  function_name = "distPublisher"

  filename         = local.zipFile
  source_code_hash = filebase64sha256(local.zipFile)

  role        = aws_iam_role.iam_for_lambda_dist_publisher.arn
  handler     = "dist/distPublisher.handler"
  runtime     = "nodejs24.x"
  memory_size = 512
  # Retained publishes are spaced one second apart per topic and a throttled
  # publish is retried in-process, so a batch can wait. Allow for that.
  timeout = 60
  publish = true
  tags    = local.tags

  # Required, not a tuning choice: the retained head is read and then
  # published in two steps, which is safe only when no other invocation can
  # retain in between. Raising this needs a different mechanism. See
  # docs/TODO/DynamoMainBatchedDistributionProposal.md ("Retained head
  # message").
  reserved_concurrent_executions = 1

  depends_on = [aws_cloudwatch_log_group.distPublisherLogRetention]

  environment {
    variables = {
      DistDbTable = local.DistDbTable
      AwsRegion   = var.AwsRegion
      IotEndpoint = data.aws_iot_endpoint.mqtt.endpoint_address
    }
  }
}

data "aws_iam_policy_document" "dist_publisher_allow_doc" {
  statement {
    actions = [
      "iot:Publish",
      "iot:RetainPublish",
    ]
    resources = [local.IotTopicArn]
  }

  statement {
    actions   = ["iot:Connect"]
    resources = [local.IotClientArn]
  }

  statement {
    actions = [
      "logs:CreateLogGroup",
      "logs:CreateLogStream",
      "logs:PutLogEvents",
    ]
    resources = ["arn:aws:logs:*:*:*"]
  }

  statement {
    actions   = ["dynamodb:Query"]
    resources = [var.DistDbArn]
  }

  statement {
    actions = [
      "dynamodb:ListStreams",
      "dynamodb:GetRecords",
      "dynamodb:GetShardIterator",
      "dynamodb:DescribeStream",
    ]
    resources = [var.DistDbStreamArn]
  }

  statement {
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.failed_publishes.arn]
  }
}

resource "aws_iam_policy" "dist_publisher_allow" {
  name_prefix = "dist_publisher_allow_"
  path        = "/"
  policy      = data.aws_iam_policy_document.dist_publisher_allow_doc.json
}

resource "aws_iam_role_policy_attachment" "dist_publisher_policy_attach" {
  role       = aws_iam_role.iam_for_lambda_dist_publisher.name
  policy_arn = aws_iam_policy.dist_publisher_allow.arn
}

output "arn" {
  value = aws_lambda_function.lambda.arn
}

output "function_name" {
  value = aws_lambda_function.lambda.function_name
}

output "failed_publishes_queue_arn" {
  value = aws_sqs_queue.failed_publishes.arn
}

output "failed_publishes_queue_name" {
  value = aws_sqs_queue.failed_publishes.name
}
